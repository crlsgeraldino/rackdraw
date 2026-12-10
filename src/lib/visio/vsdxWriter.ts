/**
 * Writes a Visio drawing (.vsdx): an Open Packaging (zip) file with one Visio page per page given.
 *
 * Shapes are given in inches with y pointing down from the top-left of the page (like the screen); the writer
 * converts to Visio's page space (y up). Pictures are PNG "foreign" shapes; boxes, ellipses, polygons and lines
 * are native geometry with Visio line/fill/text formatting, so they stay editable in Visio. Device details become
 * Shape Data.
 */
import { strToU8, zipSync } from 'fflate';

/** Shape Data field that tells RackDraw which of its own items a Visio shape was (door, window…). */
export const RD_SHAPE = 'RackDraw shape';

/** Shape Data fields that carry a camera's view (which way, how wide, how far), so it survives a trip through Visio. */
export const CAMERA_FIELDS = { direction: 'Camera direction', angle: 'Camera angle', range: 'Camera range', unit: 'Camera range unit' } as const;

/** A camera's view as Shape Data rows (only what was set). */
export function cameraViewRows(v: { direction?: number; angle?: number; range?: number; unit?: string } | undefined): [string, string][] {
  if (!v) return [];
  const out: [string, string][] = [];
  for (const k of ['direction', 'angle', 'range'] as const) {
    const n = v[k];
    if (typeof n === 'number' && Number.isFinite(n)) out.push([CAMERA_FIELDS[k], String(n)]);
  }
  if (v.unit === 'ft' || v.unit === 'm') out.push([CAMERA_FIELDS.unit, v.unit]);
  return out;
}

/** The camera view read back from a shape's Shape Data (raw: clean it with cleanCameraView), or undefined. */
export function cameraViewFromRows(data: Record<string, string>): { direction?: number; angle?: number; range?: number; unit?: string } | undefined {
  const out: { direction?: number; angle?: number; range?: number; unit?: string } = {};
  let any = false;
  for (const k of ['direction', 'angle', 'range'] as const) {
    const raw = data[CAMERA_FIELDS[k]];
    const n = raw == null || raw.trim() === '' ? NaN : Number(raw);
    if (Number.isFinite(n)) { out[k] = n; any = true; }
  }
  const u = data[CAMERA_FIELDS.unit]?.trim().toLowerCase();
  if (u === 'ft' || u === 'm') { out.unit = u; any = true; }
  return any ? out : undefined;
}

export interface VPt { x: number; y: number }
export interface VBox { x: number; y: number; w: number; h: number }

export interface VStyle {
  /** Fill colour (#rrggbb); null/undefined = no fill. */
  fill?: string | null;
  /** 0 (opaque) … 1 (invisible). */
  fillTransparency?: number;
  /** Line colour; null = no line. */
  line?: string | null;
  lineWeightPt?: number;
  dashed?: boolean;
  /** Dash / dot / dash-dot (wins over `dashed`). */
  pattern?: 'solid' | 'dash' | 'dot' | 'dashdot';
  /** Corner radius in inches. */
  rounding?: number;
  /** Drop shadow. */
  shadow?: boolean;
}

export interface VText {
  text: string;
  color?: string;
  sizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  font?: string;
  /** Vertical text: 'down' reads top-to-bottom, 'up' bottom-to-top. */
  dir?: 'across' | 'down' | 'up';
  /** Line spacing, 1 = single. */
  lineSpacing?: number;
  /** Text-block margin in inches (all four sides). */
  margin?: number;
}

/** One end of a connector glued to a shape (by its `key`): to connection point `port` (index), else to the shape. */
export interface VGlue { key: string; port?: number }

export type VShape = {
  name?: string;
  /** For gluing connectors to this shape (VShape `glue`), and for shapes that `follow` it. */
  key?: string;
  /**
   * A box that moves with another shape in Visio: a device (its label, info box, tag), or a glued connector's begin,
   * end or the middle between them (port names, cable label).
   */
  follow?: string | { key: string; at: 'begin' | 'end' | 'mid' };
  data?: [string, string][];
  /** Hyperlinks: a web address, or a page of this drawing (subAddress = page name). */
  links?: { label?: string; address?: string; subAddress?: string }[];
  text?: VText;
  /** Indexes into the page's layers. */
  layers?: number[];
  /** A Visio container (RackDraw zone, HA group); `members`: keys of the shapes in it, which move with it. */
  container?: boolean;
  members?: string[];
  /** Rotation about the centre in radians, counter-clockwise (Visio's Angle); boxes only. */
  angle?: number;
} & (
  /** `ports`: connection points (cables glue here in Visio), inches from the picture's top-left. */
  | { kind: 'image'; box: VBox; media: string; ports?: { x: number; y: number; name: string; side?: 'top' | 'bottom' | 'left' | 'right' }[]; border?: { color: string; weightPt: number; pattern?: VStyle['pattern'] } }
  | ({ kind: 'rect' | 'ellipse'; box: VBox } & VStyle)
  /** Polygon with points as fractions (0–1) of the box, y down. */
  | ({ kind: 'polygon'; box: VBox; points: VPt[] } & VStyle)
  /** Open polyline in page inches (y down). */
  /** `glue`: a connector, its ends glued to shapes so it follows them when they move in Visio. */
  | ({ kind: 'line'; points: VPt[]; arrowStart?: boolean; arrowEnd?: boolean; glue?: { begin?: VGlue; end?: VGlue } } & VStyle)
);

export interface VPage {
  name: string;
  /** Page size in inches. */
  width: number;
  height: number;
  shapes: VShape[];
  /** Visio layers on this page, in index order. */
  layers?: VLayer[];
  /** A background page. */
  background?: boolean;
  /** Index (in VDocument.pages) of the background page shown behind this one. */
  backPage?: number;
  /**
   * A scaled drawing (floor plan): how many real inches one paper inch stands for (48 at 1/4" = 1'), and the unit
   * Visio shows. Shapes are still given in paper inches; the writer stores them in real-world units, as Visio does.
   */
  drawingScale?: { realPerPaper: number; unit: 'ft' | 'm' };
}

export interface VLayer {
  name: string;
  visible: boolean;
  print: boolean;
  lock: boolean;
  active?: boolean;
}

export interface VDocument {
  pages: VPage[];
  /** PNG pictures by file name (e.g. "image1.png"). */
  media: Record<string, Uint8Array>;
  title?: string;
}

const NS = 'http://schemas.microsoft.com/office/visio/2012/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="utf-8" standalone="yes"?>\r\n';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // Characters XML 1.0 can't hold.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[\uFFFE\uFFFF]/g, '').replace(/\r/g, '&#13;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;');
const n = (v: number) => String(Math.round(v * 1e6) / 1e6);
const cell = (name: string, v: string | number, extra = '') => `<Cell N="${name}" V="${typeof v === 'number' ? n(v) : esc(v)}"${extra}/>`;
const hex = (c?: string | null) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c.toUpperCase() : c && /^#[0-9a-f]{3}$/i.test(c) ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`.toUpperCase() : null);

/** Shape Data row names must be identifiers; labels keep the human text. */
const rowName = (label: string, used: Set<string>) => {
  let base = label.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1') || 'Field';
  const first = base;
  for (let i = 2; used.has(base); i++) base = `${first}_${i}`;
  used.add(base);
  return base;
};

function styleCells(s: VStyle) {
  const out: string[] = [];
  const line = s.line === undefined ? '#000000' : hex(s.line);
  // Visio line patterns: 1 solid, 2 dash, 3 dot, 4 dash-dot.
  const pat = s.pattern ?? (s.dashed ? 'dash' : 'solid');
  out.push(cell('LinePattern', line ? { solid: 1, dash: 2, dot: 3, dashdot: 4 }[pat] : 0));
  if (line) out.push(cell('LineColor', line), cell('LineWeight', (s.lineWeightPt ?? 0.75) / 72, ' U="PT"'));
  const fill = hex(s.fill ?? null);
  out.push(cell('FillPattern', fill ? 1 : 0));
  if (fill) out.push(cell('FillForegnd', fill), cell('FillForegndTrans', s.fillTransparency ?? 0));
  if (s.rounding) out.push(cell('Rounding', s.rounding));
  if (s.shadow) out.push(cell('ShdwPattern', 1), cell('ShdwForegnd', '#000000'), cell('ShdwForegndTrans', 0.65), cell('ShapeShdwOffsetX', 0.03), cell('ShapeShdwOffsetY', -0.04), cell('ShapeShdwType', 1));
  return out.join('');
}

function textXml(t: VText | undefined, box?: { w: number; h: number }) {
  if (!t?.text) return '';
  const color = hex(t.color) ?? '#000000';
  // Vertical text: the text block is turned a quarter about the shape's centre, so its width is the shape's height.
  const turn = box && (t.dir === 'down' || t.dir === 'up')
    ? cell('TxtPinX', box.w / 2) + cell('TxtPinY', box.h / 2) + cell('TxtWidth', box.h) + cell('TxtHeight', box.w) + cell('TxtLocPinX', box.h / 2) + cell('TxtLocPinY', box.w / 2) + cell('TxtAngle', t.dir === 'down' ? -Math.PI / 2 : Math.PI / 2)
    : '';
  return (
    turn +
    cell('VerticalAlign', t.valign === 'top' ? 0 : t.valign === 'bottom' ? 2 : 1) +
    (t.margin !== undefined
      ? cell('LeftMargin', t.margin) + cell('RightMargin', t.margin) + cell('TopMargin', t.margin) + cell('BottomMargin', t.margin)
      : cell('LeftMargin', 0.04) + cell('RightMargin', 0.04) + cell('TopMargin', 0.03) + cell('BottomMargin', 0.03)) +
    `<Section N="Character"><Row IX="0">${t.font ? cell('Font', t.font) : ''}${cell('Color', color)}${cell('Size', (t.sizePt ?? 8) / 72, ' U="PT"')}${cell('Style', (t.bold ? 1 : 0) + (t.italic ? 2 : 0) + (t.underline ? 4 : 0))}${t.strike ? cell('Strikethru', 1) : ''}</Row></Section>` +
    `<Section N="Paragraph"><Row IX="0">${cell('HorzAlign', t.align === 'left' ? 0 : t.align === 'right' ? 2 : 1)}${t.lineSpacing ? cell('SpLine', -t.lineSpacing) : ''}</Row></Section>`
  );
}

/** Visio Hyperlink section: one row per link; the first is the default (followed on Ctrl+click). */
function linksXml(links?: VShape['links']) {
  if (!links?.length) return '';
  return `<Section N="Hyperlink">${links
    .map((l, i) => `<Row N="Row_${i + 1}">${cell('Description', l.label ?? '')}${cell('Address', l.address ?? '')}${cell('SubAddress', l.subAddress ?? '')}${cell('NewWindow', 0)}${cell('Default', i === 0 ? 1 : 0)}</Row>`)
    .join('')}</Section>`;
}

function dataXml(data?: [string, string][]) {
  const rows = (data ?? []).filter(([, v]) => v !== undefined && v !== null);
  if (!rows.length) return '';
  const used = new Set<string>();
  return `<Section N="Property">${rows
    .map(([label, value]) => `<Row N="${rowName(label, used)}">${cell('Value', String(value), ' U="STR"')}${cell('Label', label)}${cell('Type', 0)}</Row>`)
    .join('')}</Section>`;
}

/** Geometry rows (local inches, y up) for a closed polygon. */
function closedGeometry(pts: VPt[], noFill: boolean) {
  const rows = pts.map((p, i) => `<Row T="${i ? 'LineTo' : 'MoveTo'}" IX="${i + 1}">${cell('X', p.x)}${cell('Y', p.y)}</Row>`);
  rows.push(`<Row T="LineTo" IX="${pts.length + 1}">${cell('X', pts[0].x)}${cell('Y', pts[0].y)}</Row>`);
  return `<Section N="Geometry" IX="0">${cell('NoFill', noFill ? 1 : 0)}${cell('NoLine', 0)}${cell('NoShow', 0)}${rows.join('')}</Section>`;
}

interface PageOut { xml: string; rels: { id: string; target: string }[] }

/** A connection point's direction, pointing into the device from the side it is on (Visio's convention), so Visio routes the cable out that side. */
const DIR_X: Record<string, number> = { left: 1, right: -1 };
const DIR_Y: Record<string, number> = { top: -1, bottom: 1 };

function pageXml(page: VPage): PageOut {
  const H = page.height;
  const rels: { id: string; target: string }[] = [];
  const relFor = (media: string) => {
    const hit = rels.find((r) => r.target === `../media/${media}`);
    if (hit) return hit.id;
    const id = `rId${rels.length + 1}`;
    rels.push({ id, target: `../media/${media}` });
    return id;
  };
  // Shape ids by key, for glue; and the Connect rows gluing connector ends.
  const idOf = new Map(page.shapes.map((s, i) => [s.key, i + 1] as const).filter(([k]) => k));
  // Where a follower's offset is measured from (page inches, y up), and the formula for that point.
  const anchor = (f: NonNullable<VShape['follow']>): { x: number; y: number; fx: string; fy: string } | undefined => {
    const key = typeof f === 'string' ? f : f.key;
    const at = typeof f === 'string' ? 'pin' : f.at;
    const i = page.shapes.findIndex((s) => s.key === key);
    const s = page.shapes[i];
    if (!s) return undefined;
    const sh = `Sheet.${i + 1}!`;
    if (s.kind !== 'line') return at === 'pin' ? { x: s.box.x + s.box.w / 2, y: H - (s.box.y + s.box.h / 2), fx: `${sh}PinX`, fy: `${sh}PinY` } : undefined;
    if (at === 'pin' || !s.glue || !s.points.length) return undefined;
    const a = s.points[0], z = s.points[s.points.length - 1];
    if (at === 'begin') return { x: a.x, y: H - a.y, fx: `${sh}BeginX`, fy: `${sh}BeginY` };
    if (at === 'end') return { x: z.x, y: H - z.y, fx: `${sh}EndX`, fy: `${sh}EndY` };
    return { x: (a.x + z.x) / 2, y: H - (a.y + z.y) / 2, fx: `(${sh}BeginX+${sh}EndX)/2`, fy: `(${sh}BeginY+${sh}EndY)/2` };
  };
  const connects: string[] = [];
  // Container membership, both ways: each container lists its members, each member its containers (as Visio saves it).
  const inContainers = new Map<number, number[]>();
  page.shapes.forEach((s, i) => {
    if (!s.container) return;
    for (const m of s.members ?? []) {
      const mid = idOf.get(m);
      if (mid) inContainers.set(mid, [...(inContainers.get(mid) ?? []), i + 1]);
    }
  });
  const shapes = page.shapes.map((s, i) => {
    const id = i + 1;
    // A shape connectors glue to keeps a plain universal name (Sheet.N), which the glue formulas refer to; its own
    // name is what Visio shows.
    const name = s.key && idOf.has(s.key) ? ` NameU="Sheet.${id}"${s.name ? ` Name="${esc(s.name)}"` : ''}` : s.name ? ` NameU="${esc(s.name)}" Name="${esc(s.name)}"` : '';
    let box: VBox;
    let body = '';
    let foreign = '';
    let pin = '';
    if (s.kind === 'line') {
      const pts = s.points.length ? s.points : [{ x: 0, y: 0 }];
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const x0 = Math.min(...xs), y0 = Math.min(...ys);
      box = { x: x0, y: y0, w: Math.max(Math.max(...xs) - x0, 0.0001), h: Math.max(Math.max(...ys) - y0, 0.0001) };
      let rows = s.points.map((p, k) => `<Row T="${k ? 'LineTo' : 'MoveTo'}" IX="${k + 1}">${cell('X', p.x - box.x)}${cell('Y', box.y + box.h - p.y)}</Row>`);
      // A glued connector: a 1D shape (Begin / End) routed by Visio (right-angle, like the drawing) once a glued shape
      // moves; until then it keeps the drawn path. Each glued end is a Connect row (connection point or whole shape).
      const glued = s.glue && [s.glue.begin, s.glue.end].some((g) => g && idOf.has(g.key));
      let oneD = '';
      if (glued) {
        const a = pts[0], z = pts[pts.length - 1];
        // As Visio's own connectors: the shape runs from Begin to End (Width and Height signed, no Angle) and its
        // geometry is measured from the Begin point.
        const w = z.x - a.x, h = a.y - z.y;
        pin = cell('PinX', (a.x + z.x) / 2) + cell('PinY', H - (a.y + z.y) / 2) + cell('Width', w) + cell('Height', h) +
          cell('LocPinX', w / 2, ' F="Width*0.5"') + cell('LocPinY', h / 2, ' F="Height*0.5"') + cell('Angle', 0);
        rows = s.points.map((p, k) => `<Row T="${k ? 'LineTo' : 'MoveTo'}" IX="${k + 1}">${cell('X', p.x - a.x)}${cell('Y', a.y - p.y)}</Row>`);
        // Glue is the Begin / End formulas: the point follows the connection point (or the shape's centre).
        const at = (g?: VGlue) => {
          const to = g && idOf.get(g.key);
          if (!to) return null;
          const [x, y] = g.port !== undefined ? [`Connections.X${g.port + 1}`, `Connections.Y${g.port + 1}`] : ['PinX', 'PinY'];
          return ` F="PAR(PNT(Sheet.${to}!${x},Sheet.${to}!${y}))"`;
        };
        const fb = at(s.glue!.begin) ?? '', fe = at(s.glue!.end) ?? '';
        oneD = cell('BeginX', a.x, fb) + cell('BeginY', H - a.y, fb) + cell('EndX', z.x, fe) + cell('EndY', H - z.y, fe) +
          cell('ObjType', 2) + cell('ShapeRouteStyle', 1) + cell('ConLineRouteExt', 1) + cell('ConFixedCode', 0) + cell('GlueType', 0);
        for (const [g, from, part] of [[s.glue!.begin, 'BeginX', 9], [s.glue!.end, 'EndX', 12]] as const) {
          const to = g && idOf.get(g.key);
          if (!to) continue;
          connects.push(g.port !== undefined
            ? `<Connect FromSheet="${id}" FromCell="${from}" FromPart="${part}" ToSheet="${to}" ToCell="Connections.X${g.port + 1}" ToPart="${100 + g.port}"/>`
            : `<Connect FromSheet="${id}" FromCell="${from}" FromPart="${part}" ToSheet="${to}" ToCell="PinX" ToPart="3"/>`);
        }
      }
      body = oneD + styleCells({ ...s, fill: null }) +
        (s.arrowStart ? cell('BeginArrow', 13) + cell('BeginArrowSize', 1) : '') +
        (s.arrowEnd ? cell('EndArrow', 13) + cell('EndArrowSize', 1) : '') + dataXml(s.data) + linksXml(s.links) +
        `<Section N="Geometry" IX="0">${cell('NoFill', 1)}${cell('NoLine', 0)}${cell('NoShow', 0)}${rows.join('')}</Section>`;
    } else {
      box = s.box;
      if (s.kind === 'image') {
        const used = new Set<string>();
        const conns = s.ports?.length
          ? `<Section N="Connection">${s.ports.map((p, k) => `<Row N="${rowName(p.name, used)}" IX="${k}">${cell('X', p.x)}${cell('Y', box.h - p.y)}${cell('DirX', DIR_X[p.side ?? ''] ?? 0)}${cell('DirY', DIR_Y[p.side ?? ''] ?? 0)}${cell('Type', 0)}</Row>`).join('')}</Section>`
          : '';
        // A device outline (RackDraw's Line / Weight) is the picture shape's own line.
        const bl = s.border ? hex(s.border.color) : null;
        const line = bl
          ? cell('LinePattern', { solid: 1, dash: 2, dot: 3, dashdot: 4 }[s.border!.pattern ?? 'solid']) + cell('LineColor', bl) + cell('LineWeight', s.border!.weightPt / 72, ' U="PT"')
          : cell('LinePattern', 0);
        body = cell('ImgOffsetX', 0) + cell('ImgOffsetY', 0) + cell('ImgWidth', box.w) + cell('ImgHeight', box.h) +
          line + cell('FillPattern', 0) + textXml(s.text) + dataXml(s.data) + linksXml(s.links) + conns;
        // Schema order: cells, sections, Text, then ForeignData.
        foreign = `<ForeignData ForeignType="Bitmap" CompressionType="PNG"><Rel r:id="${relFor(s.media)}"/></ForeignData>`;
      } else {
        const { w, h } = box;
        let geo: string;
        if (s.kind === 'ellipse') {
          geo = `<Section N="Geometry" IX="0">${cell('NoFill', s.fill ? 0 : 1)}${cell('NoLine', 0)}${cell('NoShow', 0)}<Row T="Ellipse" IX="1">${cell('X', w / 2)}${cell('Y', h / 2)}${cell('A', w)}${cell('B', h / 2)}${cell('C', w / 2)}${cell('D', h)}</Row></Section>`;
        } else if (s.kind === 'polygon') {
          geo = closedGeometry(s.points.map((p) => ({ x: p.x * w, y: (1 - p.y) * h })), !s.fill);
        } else {
          geo = closedGeometry([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }], !s.fill);
        }
        body = styleCells(s) + textXml(s.text, box) + dataXml(s.data) + linksXml(s.links) + geo;
      }
    }
    // A follower's pin is a formula: its offset from the shape it follows.
    const px = box.x + box.w / 2, py = H - (box.y + box.h / 2);
    const lead = s.follow && s.kind !== 'line' ? anchor(s.follow) : undefined;
    const off = (v: number) => `${v < 0 ? '-' : '+'}${n(Math.abs(v))}`;
    const fx = lead ? ` F="${lead.fx}${off(px - lead.x)}"` : '';
    const fy = lead ? ` F="${lead.fy}${off(py - lead.y)}"` : '';
    pin ||= cell('PinX', px, fx) + cell('PinY', py, fy) + cell('Width', box.w) + cell('Height', box.h) +
      cell('LocPinX', box.w / 2, ' F="Width*0.5"') + cell('LocPinY', box.h / 2, ' F="Height*0.5"') + cell('Angle', s.kind === 'line' ? 0 : s.angle ?? 0);
    const mine = s.container ? (s.members ?? []).map((m) => idOf.get(m)).filter((x): x is number => !!x) : [];
    const theirs = inContainers.get(id) ?? [];
    const rel = (kind: number, ids: number[]) => cell('Relationships', 0, ` F="SUM(DEPENDSON(${kind},${ids.map((x) => `Sheet.${x}!SheetRef()`).join(',')}))"`);
    if (mine.length) pin += rel(1, mine);
    else if (theirs.length) pin += rel(4, theirs);
    const text = s.text?.text ? `<Text>${esc(s.text.text)}</Text>` : '';
    if (s.layers?.length) body += `<Section N="LayerMem"><Row IX="0">${cell('LayerMember', s.layers.join(';'))}</Row></Section>`;
    if (s.container) body += `<Section N="User"><Row N="msvStructureType">${cell('Value', 'Container', ' U="STR"')}</Row><Row N="msvSDContainerMargin">${cell('Value', 0.125, ' U="IN"')}</Row><Row N="msvSDContainerResize">${cell('Value', 1)}</Row></Section>`;
    return `<Shape ID="${id}"${name} Type="${s.kind === 'image' ? 'Foreign' : 'Shape'}" LineStyle="0" FillStyle="0" TextStyle="0">${pin}${body}${text}${foreign}</Shape>`;
  });
  return {
    xml: `${XML}<PageContents xmlns="${NS}" xmlns:r="${R}" xml:space="preserve"><Shapes>${shapes.join('')}</Shapes>${connects.length ? `<Connects>${connects.join('')}</Connects>` : ''}</PageContents>`,
    rels,
  };
}

function layersXml(layers?: VLayer[]) {
  if (!layers?.length) return '';
  return `<Section N="Layer">${layers.map((l, i) => `<Row IX="${i}">${cell('Name', l.name)}${cell('NameUniv', l.name)}${cell('Color', 255)}${cell('Status', 0)}` +
    `${cell('Visible', l.visible ? 1 : 0)}${cell('Print', l.print ? 1 : 0)}${cell('Active', l.active ? 1 : 0)}${cell('Lock', l.lock ? 1 : 0)}` +
    `${cell('Snap', 1)}${cell('Glue', 1)}${cell('ColorTrans', 0)}</Row>`).join('')}</Section>`;
}

function relsXml(rels: { id: string; type: string; target: string }[]) {
  return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels
    .map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"/>`)
    .join('')}</Relationships>`;
}

const DOC_XML = `${XML}<VisioDocument xmlns="${NS}" xmlns:r="${R}" xml:space="preserve">` +
  '<DocumentSettings TopPage="0" DefaultTextStyle="0" DefaultLineStyle="0" DefaultFillStyle="0" DefaultGuideStyle="0">' +
  '<GlueSettings>9</GlueSettings><SnapSettings>65847</SnapSettings><SnapExtensions>34</SnapExtensions><SnapAngles/>' +
  '<DynamicGridEnabled>1</DynamicGridEnabled><ProtectStyles>0</ProtectStyles><ProtectShapes>0</ProtectShapes>' +
  '<ProtectMasters>0</ProtectMasters><ProtectBkgnds>0</ProtectBkgnds></DocumentSettings>' +
  '<Colors><ColorEntry IX="0" RGB="#000000"/><ColorEntry IX="1" RGB="#FFFFFF"/></Colors>' +
  '<FaceNames><FaceName NameU="Calibri" Flags="325"/></FaceNames>' +
  '<StyleSheets><StyleSheet ID="0" NameU="No Style" IsCustomNameU="1" Name="No Style" IsCustomName="1">' +
  cell('EnableLineProps', 1) + cell('EnableFillProps', 1) + cell('EnableTextProps', 1) + cell('HideForApply', 0) +
  cell('LineWeight', 0.75 / 72) + cell('LineColor', '#000000') + cell('LinePattern', 1) + cell('Rounding', 0) +
  cell('BeginArrow', 0) + cell('EndArrow', 0) + cell('BeginArrowSize', 2) + cell('EndArrowSize', 2) + cell('LineCap', 0) +
  cell('FillForegnd', '#FFFFFF') + cell('FillBkgnd', '#000000') + cell('FillPattern', 1) + cell('ShdwPattern', 0) +
  cell('LeftMargin', 0.05) + cell('RightMargin', 0.05) + cell('TopMargin', 0.05) + cell('BottomMargin', 0.05) +
  cell('VerticalAlign', 1) + cell('TextBkgnd', 0) +
  `<Section N="Character"><Row IX="0">${cell('Font', 'Calibri')}${cell('Color', '#000000')}${cell('Style', 0)}${cell('Size', 11 / 72)}</Row></Section>` +
  `<Section N="Paragraph"><Row IX="0">${cell('HorzAlign', 1)}</Row></Section>` +
  '</StyleSheet></StyleSheets></VisioDocument>';

/**
 * A shape in real-world units for a scaled page: positions, sizes, points, connection points and corner rounding
 * grow by `k`; line weights, text sizes and text margins stay paper sizes (as Visio keeps them).
 */
function scaleShape(s: VShape, k: number): VShape {
  const box = (b: VBox): VBox => ({ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k });
  const r = 'rounding' in s && s.rounding !== undefined ? { rounding: s.rounding * k } : {};
  switch (s.kind) {
    case 'image': return { ...s, box: box(s.box), ports: s.ports?.map((p) => ({ ...p, x: p.x * k, y: p.y * k })) };
    case 'line': return { ...s, ...r, points: s.points.map((p) => ({ x: p.x * k, y: p.y * k })) };
    default: return { ...s, ...r, box: box(s.box) };
  }
}

/** Builds the .vsdx file. */
export function writeVsdx(doc: VDocument): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const T = 'http://schemas.microsoft.com/visio/2010/relationships';
  const pageEntries: string[] = [];
  const pageRels: { id: string; type: string; target: string }[] = [];
  const overrides: string[] = [];
  doc.pages.forEach((given, i) => {
    const k = given.drawingScale?.realPerPaper ?? 1;
    const page = k === 1 ? given : { ...given, width: given.width * k, height: given.height * k, shapes: given.shapes.map((s) => scaleShape(s, k)) };
    const out = pageXml(page);
    const file = `page${i + 1}.xml`;
    files[`visio/pages/${file}`] = strToU8(out.xml);
    if (out.rels.length) files[`visio/pages/_rels/${file}.rels`] = strToU8(relsXml(out.rels.map((r) => ({ ...r, type: `${R}/image` }))));
    pageRels.push({ id: `rId${i + 1}`, type: `${T}/page`, target: file });
    overrides.push(`<Override PartName="/visio/pages/${file}" ContentType="application/vnd.ms-visio.page+xml"/>`);
    pageEntries.push(
      `<Page ID="${i}" NameU="${page.background ? 'Background' : 'Page'}-${i + 1}" Name="${esc(page.name || `Page-${i + 1}`)}" ViewScale="-1"` +
      `${page.background ? ' Background="1"' : ''}${page.backPage !== undefined ? ` BackPage="${page.backPage}"` : ''}>` +
      `<PageSheet LineStyle="0" FillStyle="0" TextStyle="0">${cell('PageWidth', page.width)}${cell('PageHeight', page.height)}` +
      (k === 1
        ? `${cell('PageScale', 1, ' U="IN_F"')}${cell('DrawingScale', 1, ' U="IN_F"')}${cell('DrawingSizeType', 0)}${cell('DrawingScaleType', 0)}`
        // One paper inch = k real inches; custom drawing scale (DrawingScaleType 3), shown in feet or metres.
        : `${cell('PageScale', 1, ' U="IN"')}${cell('DrawingScale', k, given.drawingScale?.unit === 'm' ? ' U="M"' : ' U="FT"')}${cell('DrawingSizeType', 0)}${cell('DrawingScaleType', 3)}`) +
      `${cell('PageLeftMargin', 0.25)}${cell('PageRightMargin', 0.25)}${cell('PageTopMargin', 0.25)}${cell('PageBottomMargin', 0.25)}` +
      `${cell('PrintPageOrientation', given.width >= given.height ? 2 : 1)}${layersXml(page.layers)}</PageSheet><Rel r:id="rId${i + 1}"/></Page>`,
    );
  });
  files['visio/pages/pages.xml'] = strToU8(`${XML}<Pages xmlns="${NS}" xmlns:r="${R}" xml:space="preserve">${pageEntries.join('')}</Pages>`);
  files['visio/pages/_rels/pages.xml.rels'] = strToU8(relsXml(pageRels));
  files['visio/document.xml'] = strToU8(DOC_XML);
  // Visio refuses a drawing without a windows part ("some parts are missing or invalid"); one drawing window on the
  // first foreground page, fitted to the window.
  const first = Math.max(0, doc.pages.findIndex((p) => !p.background));
  files['visio/windows.xml'] = strToU8(
    `${XML}<Windows xmlns="${NS}" xmlns:r="${R}" xml:space="preserve">` +
    `<Window ID="0" WindowType="Drawing" ContainerType="Page" Page="${first}" ViewScale="-1"/></Windows>`,
  );
  files['visio/_rels/document.xml.rels'] = strToU8(relsXml([
    { id: 'rId1', type: `${T}/pages`, target: 'pages/pages.xml' },
    { id: 'rId2', type: `${T}/windows`, target: 'windows.xml' },
  ]));
  for (const [name, bytes] of Object.entries(doc.media)) files[`visio/media/${name}`] = bytes;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  files['docProps/core.xml'] = strToU8(
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${esc(doc.title ?? '')}</dc:title><dc:creator>RackDraw</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
  );
  files['docProps/app.xml'] = strToU8(`${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>RackDraw</Application></Properties>`);
  files['_rels/.rels'] = strToU8(relsXml([
    { id: 'rId1', type: `${T}/document`, target: 'visio/document.xml' },
    { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' },
    { id: 'rId3', type: `${R}/extended-properties`, target: 'docProps/app.xml' },
  ]));
  files['[Content_Types].xml'] = strToU8(
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/>' +
    '<Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/>' +
    '<Override PartName="/visio/windows.xml" ContentType="application/vnd.ms-visio.windows+xml"/>' +
    overrides.join('') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '</Types>',
  );
  return zipSync(files, { level: 6 });
}
