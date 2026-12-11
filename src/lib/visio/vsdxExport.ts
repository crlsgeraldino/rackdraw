'use client';

import { conePoints } from '../cameraView';
import type { ReactFlowInstance } from '@xyflow/react';
import { displayColors } from '../display';
import { DEFAULT_SETUP, pageBounds, PX_PER_IN, sheetSize } from '../pageSetup';
import { editableCopy } from '../shapeCopy';
import { realLength } from '../units';
import { turnedBox } from '../rotation';
import { fixtureDef, fixtureParts, turnPoint, wallGapBox } from '../fixtures';
import { expandFields } from '../headerFooter';
import { allLinks, listLines, patternOf, type Crop, type TextLook } from '../types';
import { resolveLink, safeMailto } from '../links';
import { realArea } from '../units';
import type { AppNode, CableData, DeviceNode, Page, Project, StencilDef } from '../types';
import { cameraViewRows, RD_SHAPE, writeVsdx, type VPage, type VPt, type VShape } from './vsdxWriter';
import { cableText, edgeRole, roleLabel } from '../cableRole';
import { drawingCables, isRackOnly } from '../rackOnly';
import { drawsAsSymbol, logicalKind, logicalSrc, symbolStencil } from '../logicalIcon';
import { logicalModel, LV, zoneOf } from '../logicalView';
import { pageLegend } from '../pageLegend';
import { endName, SCOPE_STYLE, scopeBadge } from '../compliance';
import { linkSpeed, SPEED_WIDTH } from '../redundancy';
import { cableChange, CHANGE_COLOR, deviceChange, hiddenIn } from '../scenario';
import { DEFAULT_DISPLAY } from '../display';
import { titleBlockCells } from '../export';
import { pageSheetNumber } from '../docSet';
import { endPortName } from '../cableRole';

/**
 * "Save as Visio drawing": shows each page in turn and turns what is drawn into Visio shapes — devices as pictures
 * with their details as Shape Data, cables as lines along their routed path (with colour, dashes and arrows),
 * zones, notes, drawing shapes, dimension lines, labels and info boxes as native Visio shapes and text.
 */

const PNG_MAX = 1600;
const inch = (px: number) => px / PX_PER_IN;
const pt = (px: number) => px * 0.75;

/** Rasterizes a picture (any data URL: SVG, WebP, PNG…) to PNG bytes at about `w`×`h` pixels. */
async function toPng(src: string, w: number, h: number): Promise<Uint8Array> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const k = Math.min(1, PNG_MAX / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode a picture'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Ramer–Douglas–Peucker: keeps the corners of a sampled path, drops points on straight runs. */
function simplify(pts: VPt[], tol: number): VPt[] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let worst = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const d = Math.abs((b.y - a.y) * p.x - (b.x - a.x) * p.y + b.x * a.y - b.y * a.x) / (Math.hypot(b.y - a.y, b.x - a.x) || 1);
    if (d > worst) { worst = d; at = i; }
  }
  if (worst <= tol) return [a, b];
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}

export interface ExportContext {
  rf: ReactFlowInstance<AppNode>;
  stencilOf: (id: string) => StencilDef | undefined;
  /** Shows a page on the canvas and resolves once it is drawn. */
  showPage: (page: Page) => Promise<void>;
}

/** A picture's own size (so it goes into the Visio file at full quality). */
function loadPicture(src: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 300, h: img.naturalHeight || 300 });
    img.onerror = () => resolve({ w: 300, h: 300 });
    img.src = src;
  });
}

/** Visio text settings for an item's own font (Home → Font), falling back to the usual size / weight. */
function vLook(l: TextLook, defPt: number, defBold = false) {
  return { sizePt: l.fontSize ? pt(l.fontSize) : defPt, bold: l.bold ?? defBold, italic: l.italic, underline: l.underline, strike: l.strike, font: l.fontFamily ?? clientFont, ...(l.textColor ? { color: l.textColor } : {}) };
}

/** Design → Fonts of the client being exported (set at the start of each export). */
let clientFont: string | undefined;

/** The kept part of a cropped picture, as a PNG data URL. */
function cropPicture(src: string, size: { w: number; h: number }, c: Crop, flipX?: boolean, flipY?: boolean): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const sx = size.w * c.l, sy = size.h * c.t, sw = Math.max(1, size.w * (1 - c.l - c.r)), sh = Math.max(1, size.h * (1 - c.t - c.b));
      const cv = document.createElement('canvas');
      cv.width = Math.round(sw); cv.height = Math.round(sh);
      const g = cv.getContext('2d');
      if (g && (flipX || flipY)) { g.translate(flipX ? cv.width : 0, flipY ? cv.height : 0); g.scale(flipX ? -1 : 1, flipY ? -1 : 1); }
      g?.drawImage(img, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      resolve(cv.toDataURL('image/png'));
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

/**
 * An item's links as Visio hyperlinks: only what RackDraw itself opens (web and mail addresses, and pages of this
 * client). file:, UNC (\\server\share), javascript: and other links are left out: Visio would open them on Ctrl+click
 * (a UNC link even sends the user's Windows sign-in to that server). Mail links lose any query but subject and body.
 */
export function visioLinks(links: { label?: string; address: string }[], pages: { id: string; name: string }[]): { label?: string; address?: string; subAddress?: string }[] {
  const out: { label?: string; address?: string; subAddress?: string }[] = [];
  for (const l of links) {
    const t = resolveLink(l.address);
    if (t?.kind === 'page') {
      const page = pages.find((p) => p.id === t.pageId);
      if (page) out.push({ label: l.label, subAddress: page.name });
    } else if (t?.kind === 'url') {
      const url = safeMailto(t.url);
      if (url) out.push({ label: l.label, address: url });
    }
  }
  return out;
}

export async function exportVsdx(project: Project, ctx: ExportContext): Promise<Uint8Array> {
  clientFont = project.display?.font;
  const media: Record<string, Uint8Array> = {};
  const mediaFor = new Map<string, string>(); // picture key → file name
  const addMedia = async (key: string, src: string, w: number, h: number) => {
    if (!mediaFor.has(key)) {
      const name = `image${mediaFor.size + 1}.png`;
      media[name] = await toPng(src, w, h);
      mediaFor.set(key, name);
    }
    return mediaFor.get(key)!;
  };
  const colors = displayColors(project);
  const pages: VPage[] = [];
  // Layers: the same list on every page; shapes refer to them by index.
  const layerList = project.layers ?? [];
  const vLayers = layerList.map((l) => ({ name: l.name, visible: l.visible, print: l.print !== false, lock: !!l.locked, active: !!l.active }));
  const layerIdx = (id?: string) => {
    const i = id ? layerList.findIndex((l) => l.id === id) : -1;
    return i >= 0 ? [i] : undefined;
  };
  // A background page and the pages using it share one page size, so Visio lines them up (bottom-left origin).
  const estimate = (pg: Page) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const n of pg.nodes) {
      const st = n.style as { width?: number; height?: number } | undefined;
      const w = n.measured?.width ?? n.width ?? st?.width ?? 100, h = n.measured?.height ?? n.height ?? st?.height ?? 100;
      a = Math.min(a, n.position.x); b = Math.min(b, n.position.y); c = Math.max(c, n.position.x + w); d = Math.max(d, n.position.y + h);
    }
    return a === Infinity ? null : { x: a, y: b, w: c - a, h: d - b };
  };
  const related = (pg: Page) => (pg.background
    ? project.pages.filter((x) => x.backgroundId === pg.id)
    : project.pages.filter((x) => x.id === pg.backgroundId && x.background));

  for (const pg of project.pages) {
    await ctx.showPage(pg);
    const { rf } = ctx;
    // Live geometry: what React Flow measured, so sizes match the screen.
    // Size from the drawn element (what you see), position from React Flow.
    const box = (id: string) => {
      const n = rf.getInternalNode(id);
      const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      if (!n) return null;
      return { x: n.internals.positionAbsolute.x, y: n.internals.positionAbsolute.y, w: el?.offsetWidth ?? n.measured.width ?? 0, h: el?.offsetHeight ?? n.measured.height ?? 0 };
    };
    const domBox = (el: Element) => {
      const r = el.getBoundingClientRect();
      const a = rf.screenToFlowPosition({ x: r.left, y: r.top }, { snapToGrid: false });
      const z = rf.screenToFlowPosition({ x: r.right, y: r.bottom }, { snapToGrid: false });
      return { x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y };
    };

    // Page: whole sheets around everything drawn (as on screen).
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (b: { x: number; y: number; w: number; h: number } | null) => {
      if (!b) return;
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    };
    pg.nodes.filter((n) => !isRackOnly(n)).forEach((n) => grow(box(n.id))); // rack-only devices aren't drawn here
    // A Logical network page's networks, zones and routers are drawn from the client's data, not stored as items.
    const lvIds = pg.kind === 'logical' ? [...document.querySelectorAll<HTMLElement>('.react-flow__node[data-id^="lv:"]')].map((el) => el.dataset.id!) : [];
    lvIds.forEach((id) => grow(box(id)));
    related(pg).forEach((x) => grow(estimate(x)));
    document.querySelectorAll('.react-flow__viewport .nc-infobox, .react-flow__viewport .nc-device-label').forEach((el) => grow(domBox(el)));
    const sheet = sheetSize(pg.setup ?? DEFAULT_SETUP);
    // Room along the bottom for the title block, as on screen.
    const tbOn = !!project.titleBlock?.show && !pg.background;
    const pb = pageBounds(x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 + (tbOn ? 48 : 0) }, sheet);
    const X = (v: number) => inch(v - pb.x), Y = (v: number) => inch(v - pb.y);
    const ibox = (b: { x: number; y: number; w: number; h: number }) => ({ x: X(b.x), y: Y(b.y), w: inch(b.w), h: inch(b.h) });

    const back: VShape[] = [], zones: VShape[] = [], cables: VShape[] = [], front: VShape[] = [], texts: VShape[] = [];
    // Each device's connection points by port id, so cables glue to them (and follow the device in Visio).
    const portIndex = new Map<string, string[]>();
    const ordered = [...pg.nodes].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
    for (const n of ordered) {
      const b = box(n.id);
      if (!b || !b.w || !b.h) continue;
      const layer = n.type === 'device' || n.type === 'shape' || n.type === 'measure' ? n.data.layer : undefined;
      if (isRackOnly(n)) continue; // drawn in its rack only
      if (hiddenIn(project.display?.scenario, deviceChange(n))) continue; // not in this scenario (Review → Scenario)
      const f0 = front.length, t0 = texts.length, z0 = zones.length;
      switch (n.type) {
        case 'backdrop':
          back.push({ kind: 'image', name: 'Floor plan', box: ibox(b), media: await addMedia(`bd:${n.id}`, n.data.image, n.data.naturalWidth, n.data.naturalHeight) });
          break;
        case 'zone':
          {
            const zs = n.data.style ?? 'dashed';
            const zt = n.data.showArea && pg.scale ? `${n.data.title} · ${realArea(b.w, b.h, pg.scale)}` : n.data.title;
            const zb = ibox(b);
            const head = zs === 'header' || zs === 'band';
            // The devices drawn inside the zone are its members (they move with it in Visio; it grows round them).
            const inside = pg.nodes.filter((m) => {
              if (m.type !== 'device') return false;
              const mb = box(m.id);
              if (!mb) return false;
              const cx = mb.x + mb.w / 2, cy = mb.y + mb.h / 2;
              return cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h;
            }).map((m) => m.id);
            zones.push({
              kind: 'rect', name: n.data.title, key: `zone:${n.id}`, container: true, members: inside, box: zb, line: n.data.color, dashed: zs === 'dashed', lineWeightPt: 1.5, fill: n.data.color, fillTransparency: zs === 'filled' ? 0.8 : 0.93, rounding: head ? inch(4) : inch(8),
              text: head ? undefined : { text: zt.toUpperCase(), color: n.data.color, ...vLook(n.data, 7, true), align: 'left', valign: 'top' },
            });
            // Heading band (top) or side band (left), with the title in white.
            if (zs === 'header') zones.push({ kind: 'rect', name: `${n.data.title} heading`, follow: `zone:${n.id}`, box: { x: zb.x, y: zb.y, w: zb.w, h: inch(22) }, fill: n.data.color, line: null, text: { text: zt.toUpperCase(), color: '#FFFFFF', ...vLook(n.data, 7, true), align: 'left', valign: 'middle' } });
            if (zs === 'band') zones.push({ kind: 'rect', name: `${n.data.title} heading`, follow: `zone:${n.id}`, box: { x: zb.x, y: zb.y, w: inch(28), h: zb.h }, fill: n.data.color, line: null, text: { text: zt.toUpperCase(), color: '#FFFFFF', ...vLook(n.data, 7, true), dir: 'up' } });
          }
          break;
        case 'note':
          front.push({ kind: 'rect', name: 'Note', box: ibox(b), fill: '#FEF3C7', line: '#E5C76B', lineWeightPt: 0.5, text: { text: n.data.text, ...vLook(n.data, 7.5), align: 'left', valign: 'top' } });
          break;
        case 'shape': {
          const d = n.data;
          const style = { fill: d.fill === 'transparent' ? null : d.fill, fillTransparency: d.fillTransparency ? d.fillTransparency / 100 : undefined, line: d.stroke === 'transparent' ? null : d.stroke, dashed: d.dashed, pattern: patternOf(d), lineWeightPt: pt(d.lineWidth ?? 2), shadow: d.shadow };
          // Off-page reference: the other page's name when it has no text of its own.
          const off = d.kind === 'offpage' && !d.text ? project.pages.find((x) => `page:${x.id}` === d.link)?.name ?? '' : null;
          const listed = listLines(off ?? d.text ?? '', d.list);
          const shown = listed ? listed.map((l) => (l.mark ? `${l.mark} ${l.text}` : l.text)).join('\n') : off ?? d.text;
          const text = shown ? { text: expandFields(shown, project, pg.id), color: d.textColor, sizePt: pt(d.fontSize), bold: d.bold, italic: d.italic, underline: d.underline, strike: d.strike, dir: d.textDir, lineSpacing: d.lineSpacing, margin: d.textMargin !== undefined ? inch(d.textMargin) : undefined, align: d.align, valign: d.valign, font: d.fontFamily ?? clientFont } : undefined;
          const bb = ibox(b);
          // Free rotation: Visio turns counter-clockwise, the screen clockwise.
          const rot = ((d.rotation ?? 0) % 360 + 360) % 360;
          const angle = rot && d.kind !== 'door' && (d.kind !== 'arrow' || rot % 90 !== 0) ? (-rot * Math.PI) / 180 : undefined;
          const f0s = front.length;
          if (d.kind === 'offpage') {
            const k = Math.min(bb.h / 2, bb.w / 3) / bb.w;
            front.push({ kind: 'polygon', name: 'Off-page reference', box: bb, points: [{ x: 0, y: 0 }, { x: 1 - k, y: 0 }, { x: 1, y: 0.5 }, { x: 1 - k, y: 1 }, { x: 0, y: 1 }], ...style, text });
          } else if (d.kind === 'image') {
            if (d.src) {
              const img = await loadPicture(d.src);
              const c = d.crop;
              const src = c || d.flipX || d.flipY ? await cropPicture(d.src, img, c ?? { l: 0, t: 0, r: 0, b: 0 }, d.flipX, d.flipY) : d.src;
              const w = Math.max(1, Math.round(img.w * (c ? 1 - c.l - c.r : 1))), h = Math.max(1, Math.round(img.h * (c ? 1 - c.t - c.b : 1)));
              front.push({ kind: 'image', name: 'Picture', box: bb, media: await addMedia(`img:${n.id}:${c ? [c.l, c.t, c.r, c.b].join(',') : ''}:${d.flipX ? 1 : 0}${d.flipY ? 1 : 0}`, src, w, h) });
            }
            if (d.stroke !== 'transparent' || d.text) front.push({ kind: 'rect', box: bb, fill: null, line: d.stroke === 'transparent' ? null : d.stroke, lineWeightPt: pt(d.lineWidth ?? 2), text });
          } else if (d.kind === 'table') {
            const rows = d.cells ?? [];
            const nc = Math.max(1, ...rows.map((r) => r.length));
            const cw = bb.w / nc, rh = bb.h / Math.max(1, rows.length);
            const line = d.stroke === 'transparent' ? '#374151' : d.stroke;
            rows.forEach((row, r) => {
              for (let c = 0; c < nc; c++) {
                const head = d.headerRow && r === 0;
                const v = row[c] ?? '';
                front.push({ kind: 'rect', name: 'Table cell', box: { x: bb.x + c * cw, y: bb.y + r * rh, w: cw, h: rh }, fill: head ? '#E5E7EB' : d.fill === 'transparent' ? null : d.fill, line, lineWeightPt: 0.75,
                  text: v ? { text: expandFields(v, project, pg.id), color: d.textColor, sizePt: pt(d.fontSize), bold: head || d.bold, align: d.align ?? 'left', valign: 'middle', font: d.fontFamily ?? clientFont } : undefined });
              }
            });
          } else if (d.kind === 'freeform' && d.rings?.length) {
            // Shape operations result: each outline as a filled polygon (holes are drawn as separate outlines).
            for (const r of d.rings) if (r.length >= 3) front.push({ kind: 'polygon', name: 'Shape', box: bb, points: r.map(([x, y]) => ({ x, y })), ...style });
            if (text) front.push({ kind: 'rect', box: bb, fill: null, line: null, text });
          } else if (d.kind === 'freeform') {
            const pts = (d.points ?? []).map(([px, py]) => ({ px: px * bb.w, py: py * bb.h }));
            // Turn the drawn points about the centre, so the line needs no Angle.
            const c = Math.cos((rot * Math.PI) / 180), sn = Math.sin((rot * Math.PI) / 180);
            const turned = pts.map(({ px, py }) => {
              const x = px - bb.w / 2, y = py - bb.h / 2;
              return { x: bb.x + bb.w / 2 + x * c - y * sn, y: bb.y + bb.h / 2 + x * sn + y * c };
            });
            if (turned.length > 1) front.push({ kind: 'line', name: 'Freeform', points: turned, line: d.stroke === 'transparent' ? '#374151' : d.stroke, lineWeightPt: 1.5, dashed: d.dashed });
          } else if (d.kind === 'ellipse') front.push({ kind: 'ellipse', box: bb, ...style, text });
          else if (d.kind === 'diamond') front.push({ kind: 'polygon', box: bb, points: [{ x: 0.5, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }], ...style, text });
          else if (d.kind === 'arrow') {
            const head = Math.min(b.w * 0.4, b.h) / b.w;
            let pts: VPt[] = [{ x: 0, y: 0.28 }, { x: 1 - head, y: 0.28 }, { x: 1 - head, y: 0 }, { x: 1, y: 0.5 }, { x: 1 - head, y: 1 }, { x: 1 - head, y: 0.72 }, { x: 0, y: 0.72 }];
            const rot = ((d.rotation ?? 0) % 360 + 360) % 360;
            // The arrow is drawn rotated about its centre; turn the outline the same way.
            const turn = (p: VPt): VPt => (rot === 90 ? { x: 1 - p.y, y: p.x } : rot === 180 ? { x: 1 - p.x, y: 1 - p.y } : rot === 270 ? { x: p.y, y: 1 - p.x } : p);
            pts = pts.map(turn);
            front.push({ kind: 'polygon', box: bb, points: pts, ...style, text });
          } else if (d.kind === 'door' && d.double) {
            // Double door: two leaves meeting in the middle, each with its swing (lines turned here), the doorway across
            // the whole width, then a box tagged so RackDraw opens it again as a double door at its angle.
            const r = Math.min(bb.w / 2, bb.h);
            const open = Math.max(0, Math.min(100, d.doorOpen ?? 100));
            const th = (open / 100) * (Math.PI / 2);
            const at = (a: number): VPt => ({ x: (Math.cos(a) * r) / bb.w, y: 1 - (Math.sin(a) * r) / bb.h });
            const left: VPt[] = [{ x: 0, y: 1 }, at(th)];
            for (let k = 1; k <= 12; k++) left.push(at(th * (1 - k / 12)));
            const turn = (p: VPt): VPt => { const [x, y] = turnPoint([p.x * bb.w, p.y * bb.h], bb.w, bb.h, rot); return { x: bb.x + x, y: bb.y + y }; };
            const ink = d.stroke === 'transparent' ? '#374151' : d.stroke;
            if (d.wallGap) {
              const t2 = d.wallGap / 2 / b.h;
              const corners = [{ x: 0, y: 1 - t2 }, { x: 1, y: 1 - t2 }, { x: 1, y: 1 + t2 }, { x: 0, y: 1 + t2 }].map(turn);
              const gx = Math.min(...corners.map((p) => p.x)), gy = Math.min(...corners.map((p) => p.y));
              const gw = Math.max(...corners.map((p) => p.x)) - gx, gh = Math.max(...corners.map((p) => p.y)) - gy;
              const gap = { name: 'Doorway', fill: project.display?.pageColor ?? '#FFFFFF', line: null, data: [[RD_SHAPE, 'doorway']] as [string, string][] };
              if (rot % 90 === 0) front.push({ kind: 'rect', box: { x: gx, y: gy, w: gw, h: gh }, ...gap });
              else front.push({ kind: 'polygon', box: { x: gx, y: gy, w: gw, h: gh }, points: corners.map((p) => ({ x: gw ? (p.x - gx) / gw : 0, y: gh ? (p.y - gy) / gh : 0 })), ...gap });
            }
            for (const leaf of [left, left.map((p) => ({ x: 1 - p.x, y: p.y }))]) {
              front.push({ kind: 'line', name: 'Door leaf', points: leaf.map(turn), line: ink, lineWeightPt: 1.5, data: [[RD_SHAPE, 'door-part']] });
            }
            const doorData: [string, string][] = [[RD_SHAPE, 'door'], ['Double', '1'], ['Rotation', String(rot)], ['Aspect', String(Math.round((b.h / Math.max(1, b.w)) * 10000) / 10000)], ['Color', ink]];
            if (d.wallGap) doorData.push(['Wall gap', String(d.wallGap)]);
            if (open < 100) doorData.push(['Open', String(open)]);
            front.push({ kind: 'rect', name: 'Double door', box: bb, fill: null, line: null, angle: rot ? (-rot * Math.PI) / 180 : undefined, data: doorData });
          } else if (d.kind === 'door') {
            // Leaf and swing as one line (arc sampled), in the shape's own rotation and swing.
            const r = Math.min(bb.w, bb.h);
            // Hinge, the leaf's tip (turned `th` from the wall; a right angle when fully open), then the arc back to the wall.
            const open = Math.max(0, Math.min(100, d.doorOpen ?? 100));
            const th = (open / 100) * (Math.PI / 2);
            const at = (a: number): VPt => ({ x: (Math.cos(a) * r) / bb.w, y: 1 - (Math.sin(a) * r) / bb.h });
            const local: VPt[] = [{ x: 0, y: 1 }, at(th)];
            for (let k = 1; k <= 12; k++) local.push(at(th * (1 - k / 12)));
            // The door's own drawing (fractions of its box) turned about the box's centre, any angle.
            const turn = (p: VPt): VPt => {
              const q = d.flip ? { x: 1 - p.x, y: p.y } : p;
              const [x, y] = turnPoint([q.x * bb.w, q.y * bb.h], bb.w, bb.h, rot);
              return { x: x / bb.w, y: y / bb.h };
            };
            // The doorway cut out of the wall (page colour), under the leaf.
            if (d.wallGap) {
              const t2 = d.wallGap / 2 / b.h;
              const corners = [{ x: 0, y: 1 - t2 }, { x: r / bb.w, y: 1 - t2 }, { x: r / bb.w, y: 1 + t2 }, { x: 0, y: 1 + t2 }].map(turn).map((p) => ({ x: bb.x + p.x * bb.w, y: bb.y + p.y * bb.h }));
              const gx = Math.min(...corners.map((p) => p.x)), gy = Math.min(...corners.map((p) => p.y));
              const gw = Math.max(...corners.map((p) => p.x)) - gx, gh = Math.max(...corners.map((p) => p.y)) - gy;
              const gap = { name: 'Doorway', fill: project.display?.pageColor ?? '#FFFFFF', line: null, data: [[RD_SHAPE, 'doorway']] as [string, string][] };
              // Square to the page: a rectangle; at another angle, the turned outline.
              if (rot % 90 === 0) front.push({ kind: 'rect', box: { x: gx, y: gy, w: gw, h: gh }, ...gap });
              else front.push({ kind: 'polygon', box: { x: gx, y: gy, w: gw, h: gh }, points: corners.map((p) => ({ x: gw ? (p.x - gx) / gw : 0, y: gh ? (p.y - gy) / gh : 0 })), ...gap });
            }
            // Tagged so RackDraw opens it again as a door (swing, side and doorway kept).
            const doorData: [string, string][] = [[RD_SHAPE, 'door'], ['Rotation', String(rot)], ['Flip', d.flip ? '1' : '0']];
            if (d.wallGap) doorData.push(['Wall gap', String(d.wallGap)]);
            if (open < 100) doorData.push(['Open', String(open)]);
            front.push({ kind: 'line', name: 'Door', points: local.map(turn).map((p) => ({ x: bb.x + p.x * bb.w, y: bb.y + p.y * bb.h })), line: d.stroke === 'transparent' ? '#374151' : d.stroke, lineWeightPt: 1.5, data: doorData });
          } else if (d.kind === 'window') {
            // Turned windows keep their angle and proportions, so RackDraw opens them as they were.
            const winData: [string, string][] = [[RD_SHAPE, 'window']];
            if (rot) winData.push(['Rotation', String(rot)], ['Aspect', String(Math.round((b.h / Math.max(1, b.w)) * 10000) / 10000)]);
            front.push({ kind: 'rect', name: 'Window', box: bb, fill: d.fill === 'transparent' ? null : d.fill, line: d.stroke, lineWeightPt: 1, data: winData });
            const glass = (bb.h > bb.w ? [[bb.w / 2, 0], [bb.w / 2, bb.h]] : [[0, bb.h / 2], [bb.w, bb.h / 2]]) as [number, number][];
            front.push({ kind: 'line', name: 'Window glass', points: glass.map((p) => turnPoint(p, bb.w, bb.h, rot)).map(([x, y]) => ({ x: bb.x + x, y: bb.y + y })), line: d.stroke, lineWeightPt: 0.75, data: [[RD_SHAPE, 'window-glass']] });
          } else if (d.kind === 'fixture') {
            // Stairs, cubicles, desks…: their outlines (closed ones as shapes turned by Visio, lines turned here), then
            // the label on top, tagged so RackDraw opens the fixture again.
            const def = fixtureDef(d.fixture);
            const k = def?.kind;
            const lw = d.lineWidth ?? 1.5;
            const ink = d.stroke === 'transparent' ? '#374151' : d.stroke;
            // Set into a wall: the part of the wall it replaces, cut out in the page colour (turned with it).
            if (def?.wall && d.wallGap) {
              const g = wallGapBox(def, b.w, b.h, d.wallGap);
              const corners = ([[g.x, g.y], [g.x + g.w, g.y], [g.x + g.w, g.y + g.h], [g.x, g.y + g.h]] as [number, number][])
                .map(([x, y]) => turnPoint([(x / b.w) * bb.w, (y / b.h) * bb.h], bb.w, bb.h, rot)).map(([x, y]) => ({ x: bb.x + x, y: bb.y + y }));
              const gx = Math.min(...corners.map((p) => p.x)), gy = Math.min(...corners.map((p) => p.y));
              const gw = Math.max(...corners.map((p) => p.x)) - gx, gh = Math.max(...corners.map((p) => p.y)) - gy;
              const gap = { name: 'Doorway', fill: project.display?.pageColor ?? '#FFFFFF', line: null, data: [[RD_SHAPE, 'doorway']] as [string, string][] };
              if (rot % 90 === 0) front.push({ kind: 'rect', box: { x: gx, y: gy, w: gw, h: gh }, ...gap });
              else front.push({ kind: 'polygon', box: { x: gx, y: gy, w: gw, h: gh }, points: corners.map((p) => ({ x: gw ? (p.x - gx) / gw : 0, y: gh ? (p.y - gy) / gh : 0 })), ...gap });
            }
            for (const part of k ? fixtureParts(k, b.w, b.h) : []) {
              const tag: [string, string][] = [[RD_SHAPE, 'fixture-part']];
              if (part.closed) {
                front.push({ kind: 'polygon', name: 'Fixture part', box: bb, points: part.pts.map(([x, y]) => ({ x: x / b.w, y: y / b.h })),
                  fill: part.fill === 'shape' ? style.fill : part.fill === 'tint' ? tintOf(ink) : null, line: ink, lineWeightPt: pt(lw * (part.weight ?? 1)), dashed: part.dashed, data: tag });
              } else {
                front.push({ kind: 'line', name: 'Fixture part', points: part.pts.map(([x, y]) => turnPoint([(x / b.w) * bb.w, (y / b.h) * bb.h], bb.w, bb.h, rot)).map(([x, y]) => ({ x: bb.x + x, y: bb.y + y })),
                  line: ink, lineWeightPt: pt(lw * (part.weight ?? 1)), dashed: part.dashed, data: tag });
              }
            }
            const fixData: [string, string][] = [[RD_SHAPE, 'fixture'], ['Fixture', k ?? 'stairs'], ['Color', ink], ['Rotation', String(rot)], ['Aspect', String(Math.round((b.h / Math.max(1, b.w)) * 10000) / 10000)]];
            if (def?.wall && d.wallGap) fixData.push(['Wall gap', String(d.wallGap)]);
            front.push({ kind: 'rect', name: fixtureDef(k)?.label ?? 'Fixture', box: bb, fill: null, line: null, text, data: fixData });
          } else if (d.kind === 'callout') {
            const cs = d.calloutStyle ?? 'box';
            if (cs === 'oval') front.push({ kind: 'ellipse', name: 'Callout', box: bb, ...style, text });
            else if (cs === 'line') {
              front.push({ kind: 'rect', name: 'Callout', box: bb, fill: null, line: null, text });
              front.push({ kind: 'line', points: [{ x: bb.x, y: bb.y + bb.h }, { x: bb.x + bb.w, y: bb.y + bb.h }], line: style.line ?? '#D97706', lineWeightPt: style.lineWeightPt });
            } else front.push({ kind: 'rect', name: 'Callout', box: bb, ...style, rounding: cs === 'rounded' ? Math.min(bb.h / 2, inch(24)) : inch(6), text });
            const t = d.target ? box(d.target) : null;
            if (t) {
              // Leader from the callout box edge to the middle of the item it points to.
              const cx = b.x + b.w / 2, cy = b.y + b.h / 2, tx = t.x + t.w / 2, ty = t.y + t.h / 2;
              const dx = tx - cx, dy = ty - cy;
              const k = Math.min(Math.abs(dx) > 1e-6 ? b.w / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? b.h / 2 / Math.abs(dy) : Infinity, 1);
              cables.push({ kind: 'line', name: 'Callout leader', points: [{ x: X(cx + dx * k), y: Y(cy + dy * k) }, { x: X(tx), y: Y(ty) }], line: style.line ?? '#D97706', lineWeightPt: 1 });
            }
          } else if (d.kind === 'text') front.push({ kind: 'rect', box: bb, fill: null, line: null, text });
          else front.push({ kind: 'rect', box: bb, ...style, rounding: d.kind === 'rounded' ? Math.min(inch(16), bb.h / 3) : d.rounding ? inch(d.rounding) : undefined, text });
          if (angle) front.slice(f0s).forEach((v) => { if (v.kind !== 'line') v.angle = angle; });
          break;
        }
        case 'measure': {
          const a = { x: b.x, y: b.y };
          const z = { x: b.x + n.data.dx, y: b.y + n.data.dy };
          if (n.data.variant === 'line') {
            front.push({
              kind: 'line', name: n.data.label || 'Line', points: [{ x: X(a.x), y: Y(a.y) }, { x: X(z.x), y: Y(z.y) }], line: n.data.color ?? '#374151',
              lineWeightPt: pt(n.data.thickness ?? 2), dashed: n.data.dashed, pattern: patternOf(n.data), arrowStart: n.data.arrowStart, arrowEnd: n.data.arrowEnd,
              text: n.data.label ? { text: n.data.label, sizePt: 8 } : undefined,
            });
            break;
          }
          if (n.data.variant === 'wall') {
            // "Wall thickness" (real-world on a scaled page) lets Visio users see it and RackDraw reopen it as a wall.
            const th = n.data.thickness ?? 8;
            const thick = pg.scale ? (pg.scale.unit === 'm' ? `${Math.round(th * pg.scale.perPx * 1000) / 10} cm` : `${Math.round(th * pg.scale.perPx * 12 * 10) / 10} in.`) : `${Math.round((th / 96) * 100) / 100} in.`;
            front.push({ kind: 'line', name: 'Wall', points: [{ x: X(a.x), y: Y(a.y) }, { x: X(z.x), y: Y(z.y) }], line: '#4B5563', lineWeightPt: pt(th), data: [['Wall thickness', thick]] });
            if (n.data.showLength && pg.scale) {
              // The wall's length beside it.
              const L = Math.hypot(n.data.dx, n.data.dy) || 1, ox = (-n.data.dy / L) * ((n.data.thickness ?? 8) / 2 + 10), oy = (n.data.dx / L) * ((n.data.thickness ?? 8) / 2 + 10);
              const mx = (a.x + z.x) / 2 + ox, my = (a.y + z.y) / 2 + oy;
              texts.push({ kind: 'rect', box: { x: X(mx) - 0.4, y: Y(my) - 0.08, w: 0.8, h: 0.16 }, fill: null, line: null, text: { text: realLength(L, pg.scale), sizePt: 7, color: '#334155' } });
            }
            break;
          }
          const len = Math.hypot(n.data.dx, n.data.dy);
          front.push({ kind: 'line', name: 'Dimension', points: [{ x: X(a.x), y: Y(a.y) }, { x: X(z.x), y: Y(z.y) }], line: '#334155', lineWeightPt: 1, arrowStart: true, arrowEnd: true });
          const label = [n.data.label, pg.scale ? realLength(len, pg.scale) : `${Math.round(len)}`].filter(Boolean).join(' ');
          const mid = { x: (a.x + z.x) / 2, y: (a.y + z.y) / 2 };
          texts.push({ kind: 'rect', box: { x: X(mid.x) - 0.5, y: Y(mid.y) - 0.09, w: 1, h: 0.18 }, fill: '#FFFFFF', line: null, text: { text: label, sizePt: 8, color: '#334155' } });
          break;
        }
        case 'device': {
          const d = n.data;
          const s0 = ctx.stencilOf(d.stencilId);
          if (!s0) break;
          // A page drawn with Device Look "Icons": the network symbol, as on screen.
          const s = drawsAsSymbol(pg.look, s0) ? symbolStencil(s0) : s0;
          // One picture per shape, drawn at its native size (pictures are shared by every device using the shape).
          const src = s.style === 'image' && s.image ? s.image : editableCopy(s).image!;
          const sharp = s.style === 'icon' || s !== s0 ? 2 : 1; // symbols are small: drawn at twice their size
          const name = await addMedia(`${s !== s0 ? 'sym' : 'st'}:${s.id}`, src, s.width * sharp, s.height * sharp);
          const data: [string, string][] = [
            ['Name', d.name], ['Model', d.model ?? ''], ['IP', d.ip ?? ''], ['MAC', d.mac ?? ''], ['Serial', d.serial ?? ''],
            ['Asset tag', d.assetTag ?? ''], ['Location', d.location ?? ''], ['Status', d.status ?? 'active'], ['Type', s.name],
            ...([
              ['Purchased', d.purchaseDate], ['Warranty ends', d.warrantyEnd], ['End of life', d.endOfLife],
              ['Power (W)', d.powerW === undefined ? undefined : String(d.powerW)], ['Weight (lb)', d.weightLb === undefined ? undefined : String(d.weightLb)],
              ['Carrier', d.circuit?.carrier], ['Circuit ID', d.circuit?.circuitId], ['Bandwidth', d.circuit?.bandwidth], ['Contract ends', d.circuit?.contractEnd],
              ['Monthly cost', d.circuit?.monthlyCost === undefined ? undefined : String(d.circuit.monthlyCost)],
            ] as [string, string | undefined][]).filter((x): x is [string, string] => !!x[1]),
            ...(d.extraFields ?? []).filter((f) => f.value).map((f) => [f.label || 'Field', f.value] as [string, string]),
            ...(d.notes ? [['Notes', d.notes] as [string, string]] : []),
            ...cameraViewRows(d.cameraView),
          ];
          // Ports become Visio connection points (named after the port), so cables can be glued to them in Visio.
          // A turned device: the picture at its own size around the same centre, with Visio's Angle (counter-clockwise).
          const rot = ((d.rotation ?? 0) % 360 + 360) % 360;
          // The drawn box surrounds the turned picture; recover the picture's own size around the same centre.
          let ub = b;
          if (rot && s.style !== 'icon') {
            const bw = s.width * s.scale, bh = s.height * s.scale;
            const z = b.w / turnedBox(bw, bh, rot).w;
            ub = { x: b.x + b.w / 2 - (bw * z) / 2, y: b.y + b.h / 2 - (bh * z) / 2, w: bw * z, h: bh * z };
          }
          const k = ub.w / (s.width * (s.style === 'icon' ? 1 : s.scale));
          const kk = (s.style === 'icon' ? 1 : s.scale) * k;
          const ports = s.ports.map((p) => ({ x: inch((p.x + p.w / 2) * kk), y: inch((p.y + p.h / 2) * kk), name: d.ports?.[p.id]?.label || p.label, side: p.side }));
          portIndex.set(n.id, s.ports.map((p) => p.id));
          front.push({
            kind: 'image', name: d.name, key: n.id, box: ibox(ub), media: name, ports, data: data.filter(([, v]) => v !== ''), angle: rot ? (-rot * Math.PI) / 180 : undefined,
            border: d.border ? { color: d.border.color, weightPt: (d.border.width ?? 1.5) * 0.75, pattern: d.border.pattern } : undefined,
          });
          // Label and info box as drawn.
          const el = document.querySelector(`.react-flow__node[data-id="${CSS.escape(n.id)}"]`);
          const lab = el?.querySelector('.nc-device-label');
          if (lab) {
            const lines = [...lab.children].map((c) => c.textContent ?? '').filter(Boolean);
            // The box as drawn is exactly as wide as the text; Visio takes its text margins (0.05" a side) off that and
            // its font runs a little wider, so names broke mid-word ("Intern / et"). Widen it, keeping the text in place.
            const lb = ibox(domBox(lab));
            const extra = 0.1 + lb.w * 0.15;
            const centred = s.style === 'icon';
            const wide = { ...lb, x: lb.x - (centred ? extra / 2 : 0.05), w: lb.w + extra };
            texts.push({ kind: 'rect', name: `${d.name} label`, box: wide, fill: null, line: null, text: { text: lines.join('\n'), ...vLook(d, 8, true), align: centred ? 'center' : 'left' } });
          }
          const info = el?.querySelector('.nc-infobox');
          if (info) {
            const text = (info as HTMLElement).innerText.replace(/\t/g, '  ').replace(/\n{2,}/g, '\n').trim();
            texts.push({ kind: 'rect', name: `${d.name} info`, box: ibox(domBox(info)), fill: '#FFFFFF', line: '#9CA3AF', lineWeightPt: 0.75, text: { text, sizePt: 7, align: 'left', valign: 'top' } });
          }
          break;
        }
      }
      // Hyperlinks go on the item's main shape (web links as addresses, page links as the page name).
      const links = n.type === 'backdrop' ? [] : allLinks(n.data);
      const main = zones[z0] ?? front[f0];
      if (links.length && main) {
        const safe = visioLinks(links, project.pages);
        if (safe.length) main.links = safe;
      }
      // Everything drawn for an item on a layer (picture, label, info box) goes on that Visio layer.
      const li = layerIdx(layer);
      if (li) [...front.slice(f0), ...texts.slice(t0)].forEach((v) => { v.layers = li; });
      // A device's label, info box and tags move with it in Visio.
      if (n.type === 'device') [...front.slice(f0), ...texts.slice(t0)].forEach((v) => { if (v.key !== n.id) v.follow = n.id; });
    }

    // Logical page: zone bands, network boxes (header + device list), the ISP side and routers, and their links.
    if (lvIds.length) {
      const lm = logicalModel(project, ctx.stencilOf);
      const devs = new Map([...lm.internet, ...lm.routers].map((d) => [d.id, d]));
      const nets = new Map(lm.subnets.map((x) => [x.key, x]));
      const head = LV.header / PX_PER_IN;
      for (const id of lvIds) {
        const b = box(id);
        if (!b || !b.w) continue;
        const ib = ibox(b);
        if (id.startsWith('lv:zone:')) {
          const z = zoneOf(id.slice('lv:zone:'.length));
          zones.push({ kind: 'rect', name: z.label, box: ib, fill: z.color, fillTransparency: 0.94, line: z.color, lineWeightPt: 1.5, rounding: 0.08,
            text: { text: z.label.toUpperCase(), sizePt: 9, bold: true, color: z.color, align: 'left', valign: 'top', margin: 0.08 } });
        } else if (id.startsWith('lv:net:')) {
          const n = nets.get(id.slice('lv:net:'.length));
          if (!n) continue;
          const sub = [[n.cidr, n.gateway && `GW ${n.gateway}`].filter(Boolean).join(' · '), n.dhcp ? `DHCP ${n.dhcp}` : ''].filter(Boolean).join('\n');
          const rows = n.members.slice(0, LV.maxRows).map((m) => `${m.name}${m.ip ? `   ${m.ip}` : ''}`);
          if (n.members.length > LV.maxRows) rows.push(`+ ${n.members.length - LV.maxRows} more`);
          front.push({ kind: 'rect', name: n.name, box: ib, fill: '#FFFFFF', line: n.color, lineWeightPt: 1, rounding: 0.05,
            text: { text: rows.join('\n') || 'No devices with an IP here yet', sizePt: 8, align: 'left', valign: 'top', margin: 0.06, color: '#1F2937' } });
          // The header band drawn over the box's top, its text in white.
          texts.push({ kind: 'rect', name: `${n.name} header`, box: { ...ib, h: head }, fill: n.color, line: null,
            text: { text: `${n.vlan ? `VLAN ${n.vlan} · ` : ''}${n.name}\n${sub}`, sizePt: 8, bold: true, color: '#FFFFFF', align: 'left', valign: 'top', margin: 0.06 } });
          // Pushed after the body so it's on top of it; the device list starts below it.
          front[front.length - 1] = { ...front[front.length - 1], text: { ...(front[front.length - 1] as { text: NonNullable<VShape['text']> }).text, margin: 0.06 }, box: { ...ib, y: ib.y + head - 0.02, h: ib.h - head + 0.02 } } as VShape;
          const inScope = !!project.compliance && n.scope === 'in';
          front.push({ kind: 'rect', name: `${n.name} frame`, box: ib, fill: null, line: inScope ? SCOPE_STYLE.in.color : n.color, lineWeightPt: inScope ? 2.5 : 1, rounding: 0.05 });
          // Data → Compliance: the scope badge on its top edge.
          const badge = scopeBadge(n.scope, project.compliance);
          if (badge && n.scope) {
            const bw = badge.length * 0.055 + 0.12;
            texts.push({ kind: 'rect', name: `${n.name} scope`, box: { x: ib.x + ib.w - bw - 0.08, y: ib.y - 0.08, w: bw, h: 0.16 }, fill: SCOPE_STYLE[n.scope].color, line: null, rounding: 0.03,
              text: { text: badge, sizePt: 6.5, bold: true, color: '#FFFFFF', margin: 0.01 } });
          }
        } else if (id.startsWith('lv:ext:')) {
          // An outside party the data flows to or from.
          zones.push({ kind: 'rect', name: id.slice('lv:ext:'.length), box: ib, fill: '#F5F3FF', line: '#8B5CF6', lineWeightPt: 1.5, dashed: true, rounding: 0.2,
            text: { text: id.slice('lv:ext:'.length), sizePt: 8, bold: true, color: '#4C1D95' } });
        } else if (id === 'lv:flows') {
          // The data-flow table, as on screen.
          const flows = project.compliance?.flows ?? [];
          const name = (r: string) => endName(r, lm, (did) => pg.nodes.concat(...project.pages.map((x) => x.nodes)).find((x) => x.id === did && x.type === 'device')?.data.name as string | undefined);
          const lines = flows.map((f, i) => `${i + 1}.  ${f.name}:  ${name(f.from)} → ${name(f.to)}${f.protocol ? `  (${f.protocol})` : ''}${f.encrypted === false ? '  NOT ENCRYPTED' : f.encrypted ? '  encrypted' : ''}`);
          texts.push({ kind: 'rect', name: 'Data flows', box: ib, fill: '#FFFFFF', line: '#C4B5FD', lineWeightPt: 0.75,
            text: { text: `DATA FLOWS\n${lines.join('\n')}`, sizePt: 7.5, color: '#1F2937', align: 'left', valign: 'top', margin: 0.06 } });
        } else if (id.startsWith('lv:dev:')) {
          const d = devs.get(id.slice('lv:dev:'.length));
          const st = d ? ctx.stencilOf(d.stencilId) : undefined;
          if (!d || !st) continue;
          const src = st.style === 'icon' ? editableCopy(st).image! : logicalSrc(logicalKind(st));
          const pic = { x: ib.x + ib.w / 2 - 0.34, y: ib.y, w: 0.68, h: 0.6 };
          front.push({ kind: 'image', name: d.name, box: pic, media: await addMedia(`lv:${st.style === 'icon' ? st.id : logicalKind(st)}`, src, 136, 120) });
          texts.push({ kind: 'rect', name: `${d.name} label`, box: { x: ib.x - 0.2, y: ib.y + 0.62, w: ib.w + 0.4, h: 0.36 }, fill: null, line: null,
            text: { text: [d.name, d.ip].filter(Boolean).join('\n'), sizePt: 8, bold: true, align: 'center', valign: 'top', color: '#111827' } });
        }
      }
      for (const el of document.querySelectorAll<SVGPathElement>('.react-flow__edge[data-id^="lv:"] path.react-flow__edge-path')) {
        const total = el.getTotalLength();
        const raw: VPt[] = [];
        for (let t = 0; t <= total; t += 3) raw.push(el.getPointAtLength(t));
        raw.push(el.getPointAtLength(total));
        const stroke = el.style.stroke || getComputedStyle(el).stroke;
        const hexOf = (c: string) => { const m = c.match(/\d+/g); return c.startsWith('#') ? c : m && m.length >= 3 ? `#${m.slice(0, 3).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}` : '#334155'; };
        const dashed = /\b[1-9]\d*\s+[1-9]/.test(el.style.strokeDasharray || '');
        cables.push({ kind: 'line', name: 'Link', points: simplify(raw, 0.6).map((q) => ({ x: X(q.x), y: Y(q.y) })), line: hexOf(stroke), lineWeightPt: 1.8, dashed });
        // A data flow's number, where it sits on screen.
        const label = el.closest('.react-flow__edge')?.querySelector<SVGTextElement>('.react-flow__edge-text');
        if (label?.textContent) {
          const bb = label.getBBox();
          const r = 0.09;
          texts.push({ kind: 'ellipse', name: `Flow ${label.textContent}`, box: { x: X(bb.x + bb.width / 2) - r, y: Y(bb.y + bb.height / 2) - r, w: 2 * r, h: 2 * r }, fill: hexOf(stroke), line: null,
            text: { text: label.textContent, sizePt: 7, bold: true, color: '#FFFFFF', margin: 0 } });
        }
      }
    }

    // Cables along their drawn path.
    // Cables through rack-only patch panels go out as the one line the diagram draws ("via" the panels).
    const drawn = drawingCables(pg.nodes, pg.edges, ctx.stencilOf);
    for (const e of [...pg.edges.filter((x) => !drawn.hidden.has(x.id)), ...drawn.via]) {
      const d = (e.data ?? { cable: 'Cat6' }) as CableData;
      const chg = cableChange(e, new Map(pg.nodes.map((x) => [x.id, x])));
      if (hiddenIn(project.display?.scenario, chg)) continue;
      const path = document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${CSS.escape(e.id)}"] path.react-flow__edge-path`);
      if (!path) continue;
      const total = path.getTotalLength();
      const raw: VPt[] = [];
      for (let s = 0; s <= total; s += 3) raw.push(path.getPointAtLength(s));
      raw.push(path.getPointAtLength(total));
      const pts = simplify(raw, 0.6).map((p) => ({ x: X(p.x), y: Y(p.y) }));
      // Faster links heavier, as on screen (unless the cable has its own weight).
      const sp = linkSpeed(e, new Map(pg.nodes.map((x) => [x.id, x])), ctx.stencilOf);
      const st0 = sp && !d.weight ? { ...colors.cable(d), width: SPEED_WIDTH[sp] } : colors.cable(d);
      const shown = project.display?.scenario === 'changes' && chg ? chg : undefined;
      const st = shown ? { ...st0, color: CHANGE_COLOR[shown], dash: shown === 'remove' ? '7 4' : st0.dash } : st0;
      const role = edgeRole(pg.nodes, { ...e, data: d }, ctx.stencilOf);
      const arrows = d.arrows ?? 'none';
      const ends = [pg.nodes.find((x) => x.id === e.source), pg.nodes.find((x) => x.id === e.target)].map((x) => (x?.type === 'device' ? x.data.name : x?.type === 'shape' ? x.data.text : ''));
      // Glued at both ends: to the port's connection point, else to the device itself.
      const glueTo = (id: string, handle?: string | null) => {
        const ids = portIndex.get(id);
        if (!ids) return undefined;
        const k = handle ? ids.indexOf(handle) : -1;
        return { key: id, ...(k >= 0 ? { port: k } : {}) };
      };
      cables.push({
        kind: 'line', name: `${d.cable} ${ends.join(' – ')}`, key: `cable:${e.id}`, points: pts, layers: layerIdx(d.layer), line: st.color, lineWeightPt: pt(st.width), dashed: !!st.dash,
        glue: { begin: glueTo(e.source, e.sourceHandle), end: glueTo(e.target, e.targetHandle) },
        arrowStart: arrows === 'start' || arrows === 'both', arrowEnd: arrows === 'end' || arrows === 'both',
        data: [['Cable', d.cable], ['Function', roleLabel(role) ?? ''], ['From', ends[0] ?? ''], ['To', ends[1] ?? ''], ['VLAN', d.vlan ?? ''], ['Length', d.length ?? ''], ['Label', d.label ?? '']].filter(([, v]) => v !== '') as [string, string][],
      });
      // Design → Cable Text → port names at the ends: each end's port name, along the cable where it leaves vertically.
      if (project.display?.cablePorts) {
        const node = (id: string) => pg.nodes.find((x): x is DeviceNode => x.id === id && x.type === 'device');
        const endsAt = [[node(e.source), e.sourceHandle, true], [node(e.target), e.targetHandle, false]] as const;
        for (const [n, h, fromStart] of endsAt) {
          const name = n ? endPortName(n, ctx.stencilOf(n.data.stencilId), h) : '';
          if (!name) continue;
          const probe = (dd: number) => path.getPointAtLength(fromStart ? dd : total - dd);
          const p0 = probe(2), p1 = probe(Math.min(total / 2, 10));
          const vertical = Math.abs(p1.y - p0.y) > Math.abs(p1.x - p0.x);
          const len = name.length * 4.9 + 4;
          const q = probe(Math.min(total / 2.2, vertical ? 5 + len / 2 : Math.min(22, total / 4)));
          const w = Math.max(0.16, name.length * 0.052 + 0.08), h2 = 0.12;
          texts.push({ kind: 'rect', name: `${name} port`, follow: { key: `cable:${e.id}`, at: fromStart ? 'begin' : 'end' }, box: { x: X(q.x) - w / 2, y: Y(q.y) - h2 / 2, w, h: h2 }, angle: vertical ? Math.PI / 2 : undefined,
            fill: '#FFFFFF', line: st.color, lineWeightPt: 0.4, text: { text: name, sizePt: 5.5, color: '#374151', margin: 0.01 } });
        }
      }
      const text = cableText(d, role, d.tag ?? project.display?.cableTag ?? 'label');
      if (text) {
        const mid = path.getPointAtLength(total * (d.labelAt ?? 0.5));
        const w = Math.max(0.4, text.length * 0.062 + 0.12); // room for Visio's text margins and wider font
        texts.push({ kind: 'rect', follow: { key: `cable:${e.id}`, at: 'mid' }, box: { x: X(mid.x) - w / 2, y: Y(mid.y) - 0.08, w, h: 0.16 }, fill: '#FFFFFF', line: st.color, lineWeightPt: 0.5, text: { text, color: st.color, ...vLook(d, 6.5) } });
      }
    }

    // Camera views (floor plans): each cone as a translucent polygon behind the devices, moving with its camera.
    for (const c of document.querySelectorAll<SVGPathElement>('.nc-camera-views path[data-camera]:not(.nc-noprint)')) {
      const [cx, cy, dir, ang, r] = ['cx', 'cy', 'dir', 'angle', 'r'].map((k) => Number(c.dataset[k]));
      if (![cx, cy, dir, ang, r].every(Number.isFinite) || r <= 0) continue;
      const pts = conePoints(cx, cy, dir, ang, r);
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      const bx = Math.min(...xs), by = Math.min(...ys), bw = Math.max(1, Math.max(...xs) - bx), bh = Math.max(1, Math.max(...ys) - by);
      zones.push({ kind: 'polygon', name: 'Camera view', follow: c.dataset.camera, data: [[RD_SHAPE, 'camera-view']], box: ibox({ x: bx, y: by, w: bw, h: bh }),
        points: pts.map(([x, y]) => ({ x: (x - bx) / bw, y: (y - by) / bh })), fill: '#F59E0B', fillTransparency: 0.84, line: '#D97706', lineWeightPt: 0.9, dashed: true });
    }

    // HA pairs / stacks (dashed outline + label) and link bundles (oval across the cables), as drawn on screen.
    for (const g of document.querySelectorAll<SVGGElement>('.nc-redundancy [data-nc-group]')) {
      const [gx, gy, gw, gh] = ['x', 'y', 'w', 'h'].map((k) => Number(g.dataset[k]));
      if (![gx, gy, gw, gh].every(Number.isFinite)) continue;
      const label = g.dataset.ncGroup ?? '';
      // A container round its devices: they move together in Visio. RackDraw redraws it from the page on opening.
      const key = `group:${gx},${gy}`;
      zones.push({ kind: 'rect', name: label, key, container: true, members: (g.dataset.members ?? '').split(' ').filter(Boolean), data: [[RD_SHAPE, 'redundancy']],
        box: ibox({ x: gx, y: gy, w: gw, h: gh }), fill: null, line: '#475569', lineWeightPt: 1.1, dashed: true, rounding: Math.min(0.27, inch(gh) / 2) });
      texts.push({ kind: 'rect', name: `${label} label`, follow: key, data: [[RD_SHAPE, 'redundancy']], box: { x: X(gx) + 0.15, y: Y(gy) - 0.085, w: label.length * 0.065 + 0.14, h: 0.17 }, fill: '#FFFFFF', line: '#475569', lineWeightPt: 0.75, rounding: 0.08,
        text: { text: label, sizePt: 7, bold: true, color: '#475569' } });
    }
    for (const r of document.querySelectorAll<SVGGElement>('.nc-redundancy [data-nc-ring]')) {
      const [cx, cy, rx, ry, ang] = ['cx', 'cy', 'rx', 'ry', 'angle'].map((k) => Number(r.dataset[k]));
      if (![cx, cy, rx, ry, ang].every(Number.isFinite)) continue;
      const label = r.dataset.ncRing ?? '';
      // The oval (and its label) keeps its place on the bundle's first cable when devices move in Visio.
      const first = (r.dataset.edges ?? '').split(' ').filter(Boolean)[0];
      const on = first ? { key: `cable:${first}`, at: 'mid' as const } : undefined;
      front.push({ kind: 'ellipse', name: label, follow: on, data: [[RD_SHAPE, 'redundancy']], box: { x: X(cx - rx), y: Y(cy - ry), w: inch(2 * rx), h: inch(2 * ry) }, angle: (-ang * Math.PI) / 180, fill: null, line: '#111827', lineWeightPt: 1.2 });
      const t = r.querySelector('text');
      const tx = Number(t?.getAttribute('x')), ty = Number(t?.getAttribute('y'));
      if (Number.isFinite(tx) && Number.isFinite(ty)) {
        const w = label.length * 0.062 + 0.1;
        const mid = t?.getAttribute('text-anchor') === 'middle';
        texts.push({ kind: 'rect', name: `${label} label`, follow: on, data: [[RD_SHAPE, 'redundancy']], box: { x: X(tx) - (mid ? w / 2 : 0.02), y: Y(ty) - 0.12, w, h: 0.15 }, fill: null, line: null, text: { text: label, sizePt: 7, bold: true, color: '#111827', align: mid ? 'center' : 'left', margin: 0.01 } });
      }
    }

    // The page's legend (lib/pageLegend.ts) in the top-right corner of its first sheet, and the title block along the
    // bottom, as on screen and in the PDF.
    const lg = (project.display ?? DEFAULT_DISPLAY).showLegend && !pg.background ? pageLegend(project, pg, ctx.stencilOf) : [];
    if (lg.length) {
      const rows = lg.reduce((n, g) => n + 1 + g.items.length, 0) + 1;
      const lw = 1.7, rh = 0.16, lx = inch(sheet.w) - 0.3 - lw, ly = 0.3;
      texts.push({ kind: 'rect', name: 'Legend', box: { x: lx, y: ly, w: lw, h: rows * rh + 0.1 }, fill: '#FFFFFF', line: '#9CA3AF', lineWeightPt: 0.75,
        text: { text: 'LEGEND', sizePt: 7, bold: true, color: '#374151', align: 'left', valign: 'top', margin: 0.05 } });
      let r = 1;
      for (const g of lg) {
        texts.push({ kind: 'rect', name: `Legend ${g.title}`, box: { x: lx + 0.05, y: ly + 0.05 + r * rh, w: lw - 0.1, h: rh }, fill: null, line: null,
          text: { text: g.title.toUpperCase(), sizePt: 6, bold: true, color: '#6B7280', align: 'left', margin: 0.01 } });
        r++;
        for (const it of g.items) {
          const cy = ly + 0.05 + r * rh + rh / 2;
          if (it.kind === 'line') {
            texts.push({ kind: 'line', name: `Legend ${it.label}`, points: [{ x: lx + 0.08, y: cy }, { x: lx + 0.38, y: cy }], line: it.color, lineWeightPt: Math.max(1, (it.width ?? 2) * 0.75), dashed: !!it.dash });
          } else if (it.kind === 'ring') {
            texts.push({ kind: 'ellipse', name: `Legend ${it.label}`, box: { x: lx + 0.19, y: cy - 0.06, w: 0.05, h: 0.12 }, fill: null, line: it.color, lineWeightPt: 1 });
          } else if (it.kind === 'group') {
            texts.push({ kind: 'rect', name: `Legend ${it.label}`, box: { x: lx + 0.1, y: cy - 0.045, w: 0.24, h: 0.09 }, fill: null, line: it.color, lineWeightPt: 1, dashed: true, rounding: 0.04 });
          } else {
            texts.push({ kind: 'rect', name: `Legend ${it.label}`, box: { x: lx + 0.17, y: cy - 0.045, w: 0.09, h: 0.09 }, fill: it.kind === 'swatch' ? it.color : null, line: it.color, lineWeightPt: 1, dashed: it.kind === 'outline' });
          }
          texts.push({ kind: 'rect', name: `Legend ${it.label} text`, box: { x: lx + 0.44, y: cy - rh / 2, w: lw - 0.5, h: rh }, fill: null, line: null,
            text: { text: it.label, sizePt: 6.5, color: '#1F2937', align: 'left', margin: 0.01 } });
          r++;
        }
      }
    }
    if (tbOn) {
      const nonBg = project.pages.filter((x) => !x.background);
      const cells = [...titleBlockCells(project, pg.name, pageSheetNumber(project, pg)), { label: 'Page', value: `${nonBg.findIndex((x) => x.id === pg.id) + 1} of ${nonBg.length}`, weight: 0.6 }];
      const total = cells.reduce((a, c) => a + c.weight, 0);
      const tw = inch(pb.w) - 0.25, th = 0.42, ty = inch(pb.h) - 0.125 - th;
      let tx = 0.125;
      for (const c of cells) {
        const cw = (tw * c.weight) / total;
        texts.push({ kind: 'rect', name: `Title block ${c.label}`, box: { x: tx, y: ty, w: cw, h: th }, fill: '#FFFFFF', line: '#6B7280', lineWeightPt: 0.75,
          text: { text: `${c.label.toUpperCase()}\n${c.value || ' '}`, sizePt: 7, color: '#111827', align: 'left', valign: 'middle', margin: 0.05 } });
        tx += cw;
      }
    }

    // A floor plan with a drawing scale is saved as a scaled Visio page: real inches per paper inch (96 px each).
    const drawingScale = pg.scale ? { realPerPaper: (pg.scale.unit === 'm' ? pg.scale.perPx / 0.0254 : pg.scale.perPx * 12) * 96, unit: pg.scale.unit } : undefined;
    pages.push({ name: pg.name, width: inch(pb.w), height: inch(pb.h), shapes: [...back, ...zones, ...cables, ...front, ...texts], layers: vLayers, background: pg.background, drawingScale });
  }
  // Background pages by index.
  project.pages.forEach((pg, i) => {
    const b = pg.backgroundId ? project.pages.findIndex((x) => x.id === pg.backgroundId && x.background) : -1;
    if (b >= 0 && !pg.background) pages[i].backPage = b;
  });
  return writeVsdx({ pages, media, title: project.name });
}

/** A light shade of a line colour (desk tops): 12% of it over white. */
function tintOf(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#F3F4F6';
  const v = parseInt(m[1], 16);
  const mix = (c: number) => Math.round(255 - (255 - c) * 0.12).toString(16).padStart(2, '0');
  return `#${mix(v >> 16)}${mix((v >> 8) & 255)}${mix(v & 255)}`.toUpperCase();
}
