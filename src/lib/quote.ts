/**
 * Cost estimate / quote from the Bill of Materials: unit prices from the price book, labor hours estimated from the
 * work the diagram shows (cable drops, fiber runs, rack equipment, endpoints, racks, patch cords), markup and tax on
 * materials, and circuits / services as monthly recurring charges.
 */
import { billOfMaterials, scopeBom, type BomRow, type BomSection, type OnSite, type Stencils, type WorkCounts } from './bom';
import type { Project } from './types';

export type LaborTask = 'copperRuns' | 'fiberRuns' | 'rackDevices' | 'endpoints' | 'racks' | 'cords' | 'deviceHours';

export interface QuoteSettings {
  /** ISO currency code, e.g. USD, EUR, GBP. */
  currency?: string;
  /** Markup on materials, %. */
  markupPct?: number;
  /** Sales tax on materials (after markup), %. */
  taxPct?: number;
  /** Labor rate per hour. */
  laborRate?: number;
  /** Hours per unit of each task (missing = default). */
  hours?: Partial<Record<LaborTask, number>>;
  /** Days the quote is valid. */
  validDays?: number;
  /** Notes / terms printed on the quote. */
  notes?: string;
  /** The prices this client's quote used (so the file / backup quotes the same on another computer). */
  prices?: Record<string, number>;
  /** What the client already has (not quoted): replacing only some of the equipment, reusing their rack, … */
  onSite?: OnSite;
}

export const LABOR_TASKS: { key: LaborTask; label: string; unit: string; hours: number }[] = [
  { key: 'copperRuns', label: 'Pull, terminate and test copper drops', unit: 'drop', hours: 1 },
  { key: 'fiberRuns', label: 'Pull, terminate and test fiber runs', unit: 'run', hours: 2.5 },
  { key: 'rackDevices', label: 'Mount and configure rack equipment', unit: 'device', hours: 1.5 },
  { key: 'endpoints', label: 'Install and set up endpoints (APs, cameras, phones, PCs…)', unit: 'device', hours: 0.5 },
  { key: 'racks', label: 'Assemble and dress racks', unit: 'rack', hours: 3 },
  { key: 'cords', label: 'Patch and label cords', unit: 'cord', hours: 0.1 },
  { key: 'deviceHours', label: 'Install equipment with its own time (set on the device)', unit: 'hour', hours: 1 },
];

export const QUOTE_DEFAULTS: Required<Omit<QuoteSettings, 'hours' | 'notes' | 'prices' | 'onSite'>> = { currency: 'USD', markupPct: 20, taxPct: 0, laborRate: 95, validDays: 30 };

export interface QuoteLine {
  section: string;
  key: string;
  item: string;
  detail: string;
  qty: number;
  unit: string;
  price?: number;
  amount: number;
  monthly?: boolean;
}

export interface Quote {
  lines: QuoteLine[];
  /** What the client already has: listed on the quote, not priced. Detail starts with the section. */
  onSite: BomRow[];
  /** The work the labor estimate counts (only what is supplied). */
  work: WorkCounts;
  labor: { key: LaborTask; label: string; qty: number; unit: string; hoursEach: number; hours: number; amount: number }[];
  materials: number;
  markup: number;
  tax: number;
  laborHours: number;
  labor$: number;
  oneTime: number;
  monthly: number;
  unpriced: number;
}

/** Bulk cable is priced per foot; everything else per unit. */
export function priceQuote(all: BomSection[], allWork: WorkCounts, prices: Record<string, number>, s: QuoteSettings = {}): Quote {
  const set = { ...QUOTE_DEFAULTS, ...s };
  const { sections, onSite, work } = scopeBom(all, allWork, s.onSite);
  const lines: QuoteLine[] = sections.flatMap((sec) =>
    sec.rows.map((r) => {
      const price = r.price ?? prices[r.priceKey ?? r.key];
      return { section: sec.title, key: r.key, item: r.item, detail: r.detail, qty: r.qty, unit: r.unit, price, amount: price !== undefined ? price * r.qty : 0, monthly: sec.title === 'Circuits & services' };
    }),
  );
  const materials = lines.filter((l) => !l.monthly).reduce((t, l) => t + l.amount, 0);
  const markup = (materials * set.markupPct) / 100;
  const tax = ((materials + markup) * set.taxPct) / 100;
  const labor = LABOR_TASKS.map((t) => {
    const hoursEach = s.hours?.[t.key] ?? t.hours;
    const qty = work[t.key];
    const hours = Math.round(qty * hoursEach * 10) / 10;
    return { key: t.key, label: t.label, qty, unit: t.unit, hoursEach, hours, amount: hours * set.laborRate };
  }).filter((l) => l.qty);
  const laborHours = labor.reduce((t, l) => t + l.hours, 0);
  const labor$ = laborHours * set.laborRate;
  return {
    lines, onSite, work, labor, materials, markup, tax, laborHours, labor$,
    oneTime: materials + markup + tax + labor$,
    monthly: lines.filter((l) => l.monthly).reduce((t, l) => t + l.amount, 0),
    unpriced: lines.filter((l) => l.price === undefined).length,
  };
}

/**
 * The client's quote as the Bill of Materials dialog prices it: its bill, its quote settings (what is already on
 * site, markup, tax, labor), and the prices the client's file keeps, overlaid by the price book when one is given
 * (the dialog's order: the book wins). For reports (the proposal PDF) that print prices, not only quantities.
 */
export function projectQuote(p: Project, stencil: Stencils, book: Record<string, number> = {}): Quote {
  const b = billOfMaterials(p, stencil);
  return priceQuote(b.sections, b.work, { ...p.quote?.prices, ...book }, p.quote ?? {});
}

/**
 * A warning for a quote that covers everything as supplied while the drawing marks new / going work: the tech never
 * clicked "Quote what's planned", so the client's existing equipment is quoted. Undefined when there is nothing to say.
 */
export function quoteScopeNote(p: Project): string | undefined {
  if (Object.keys(p.quote?.onSite ?? {}).length) return undefined;
  const marked = p.pages.some((pg) => pg.nodes.some((n) => n.type === 'device' && (n.data.status === 'planned' || n.data.status === 'retired')) || pg.edges.some((e) => e.data?.change === 'new' || e.data?.change === 'remove'));
  return marked
    ? 'Every line is quoted as supplied, including equipment the client already has. To quote only the planned work, open Data → Bill of Materials and click "Quote what\'s planned".'
    : undefined;
}

/** The priced lines of a quote section as table rows: Qty, Item, Detail, Unit price, Amount (in the quote's currency). */
export function quoteTableRows(q: Quote, section: string, currency = QUOTE_DEFAULTS.currency): string[][] {
  return q.lines.filter((l) => l.section === section).map((l) => [
    `${l.qty.toLocaleString()} ${l.unit === 'each' ? '' : l.unit}`.trim(), l.item, l.detail,
    l.price !== undefined ? money(l.price, currency) : '—', l.price !== undefined ? money(l.amount, currency) : '—',
  ]);
}

/**
 * A typed price, in either way of writing numbers: "$8,500", "12.99", "1.200,50" and "45,5" (decimal comma),
 * "€ 1.234" and "1.234.567" (dots between thousands). Text without digits, or a negative number, is not a price.
 */
export function parsePrice(text: string): number | undefined {
  let t = text.trim().replace(/[^\d.,-]/g, '');
  if (!/\d/.test(t) || t.startsWith('-')) return undefined;
  const commas = (t.match(/,/g) ?? []).length, dots = (t.match(/\./g) ?? []).length;
  const thousands = (sep: '.' | ',') => t.split(sep).join('');
  if (commas && dots) {
    // Both: the last one is the decimal separator.
    t = t.lastIndexOf(',') > t.lastIndexOf('.') ? thousands('.').replace(',', '.') : thousands(',');
  } else if (commas) {
    // "45,5" / "45,50" is a decimal comma; "1,234" and "1,234,567" separate thousands.
    t = commas === 1 && /,\d{1,2}$/.test(t) ? t.replace(',', '.') : thousands(',');
  } else if (dots > 1 || /^[1-9]\d{0,2}\.\d{3}$/.test(t)) {
    // "1.234.567", or "1.200" (a dot then exactly three digits): thousands, as written in most of Europe.
    t = thousands('.');
  }
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
}

export function money(n: number, currency = 'USD') {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

/** The quote as sheet rows: lines, labor, then the totals. */
export function quoteRows(q: Quote, s: QuoteSettings = {}): (string | number)[][] {
  const set = { ...QUOTE_DEFAULTS, ...s };
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return [
    ...q.lines.map((l) => [l.section, l.qty, l.unit, l.item, l.detail, l.price ?? '', l.price !== undefined ? r2(l.amount) : '', l.monthly ? 'monthly' : '']),
    ...q.onSite.map((r) => ['Already on site', r.qty, r.unit, r.item, r.detail, '', '', 'not quoted']),
    ...q.labor.map((l) => ['Labor', l.hours, 'h', l.label, `${l.qty} ${l.unit}${l.qty === 1 ? '' : 's'} × ${l.hoursEach} h`, set.laborRate, r2(l.amount), '']),
    [],
    ['', '', '', 'Materials', '', '', r2(q.materials), ''],
    ['', '', '', `Markup ${set.markupPct}%`, '', '', r2(q.markup), ''],
    ...(set.taxPct ? [['', '', '', `Tax ${set.taxPct}%`, '', '', r2(q.tax), '']] : []),
    ['', '', '', `Labor (${r2(q.laborHours)} h)`, '', '', r2(q.labor$), ''],
    ['', '', '', 'Total (one-time)', '', '', r2(q.oneTime), ''],
    ...(q.monthly ? [['', '', '', 'Monthly recurring', '', '', r2(q.monthly), 'monthly']] : []),
  ];
}
export const QUOTE_HEADER = ['Section', 'Qty', 'Unit', 'Item', 'Detail', 'Unit price', 'Amount', 'Billing'];
