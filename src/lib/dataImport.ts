/**
 * Spreadsheet data linking (like Visio's "Link Data to Shapes"): read a CSV or Excel sheet, map its columns to
 * device fields, match rows to devices, and preview/apply the changes. The mapping is remembered per client so the
 * same sheet can be re-applied ("Refresh") after it is edited.
 */
import { DEVICE_STATUSES } from './types';
import { unzipLimited, XLSX_LIMITS } from './zipSafe';
import type { DeviceData, DeviceNode, ExtraField, FieldDef, Project, StencilDef } from './types';
import { allDevices } from './project';
import { parseMeasureText, parseNumberText } from './numberText';

export interface Table {
  headers: string[];
  rows: string[][];
  /** Each data row's number in the sheet (as Excel shows it), when blank rows were left out. */
  rowNumbers?: number[];
}

/* ------------------------------------------------------------------ */
/*  Reading files                                                      */
/* ------------------------------------------------------------------ */

/** Excel's own limits: anything bigger is damaged (and would freeze the app). */
const MAX_COLS = 16_384;
const MAX_ROWS = 1_048_576;

/** RFC 4180-style CSV parser; detects comma, semicolon or tab delimiters. */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^\ufeff/, '');
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Reads the first worksheet of an .xlsx file into rows of text. */
const MAX_CELLS = 5_000_000;

export function readXlsx(bytes: Uint8Array, numbers?: number[]): string[][] {
  const files = unzipLimited(bytes, XLSX_LIMITS, (n) => n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || n === 'xl/sharedStrings.xml' || n === 'xl/styles.xml' || n.startsWith('xl/worksheets/sheet'));
  const dec = (n: string) => (files[n] ? new TextDecoder().decode(files[n]) : '');
  const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');

  // First sheet in workbook order → its part via the workbook relationships.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = dec('xl/workbook.xml');
  const rels = dec('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const rid = xml(wb).getElementsByTagName('sheet')[0]?.getAttribute('r:id');
    const rel = Array.from(xml(rels).getElementsByTagName('Relationship')).find((r) => r.getAttribute('Id') === rid);
    const target = rel?.getAttribute('Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  }
  const shared = Array.from(xml(dec('xl/sharedStrings.xml') || '<sst/>').getElementsByTagName('si')).map((si) =>
    Array.from(si.getElementsByTagName('t')).map((t) => t.textContent ?? '').join(''),
  );
  const sheet = dec(sheetPath);
  if (!sheet) throw new Error('The workbook has no readable worksheet.');
  // Excel keeps a date as a number (days since 1900) with a date format: the style says which numbers are dates.
  const dateStyles = xlsxDateStyles(dec('xl/styles.xml'));
  const date1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(wb);

  /** Column index of a cell reference ("C7" → 2); -1 when it isn't one Excel could have written (A … XFD). */
  const col = (ref: string) => {
    const m = /^([A-Z]{1,3})\d*$/.exec(ref.toUpperCase());
    if (!m) return -1;
    let n = 0;
    for (const c of m[1]) n = n * 26 + (c.charCodeAt(0) - 64);
    return n - 1 < MAX_COLS ? n - 1 : -1;
  };
  const out: string[][] = [];
  // Rows are filled out to their last value: a sheet with a stray value far to the right on every row would take
  // billions of cells, so there is a limit on the whole table.
  let total = 0;
  for (const r of Array.from(xml(sheet).getElementsByTagName('row'))) {
    if (out.length >= MAX_ROWS) throw new Error('The sheet has more rows than Excel allows; it may be damaged.');
    const cells: string[] = [];
    let next = 0;
    for (const c of Array.from(r.getElementsByTagName('c'))) {
      const t = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      let val = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? c.getElementsByTagName('t')[0]?.textContent ?? '' : t === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v;
      if (t === 'd') val = /^\d{4}-\d{2}-\d{2}/.exec(v)?.[0] ?? v; // an ISO date cell: the day as written
      else if ((!t || t === 'n') && v && dateStyles.has(Number(c.getAttribute('s') ?? 0))) val = excelSerialDate(Number(v), date1904) || v;
      // A cell without a reference is the one after the previous cell.
      const ref = c.getAttribute('r');
      const i = ref ? col(ref) : next;
      if (i < 0 || i >= MAX_COLS) continue;
      if (val !== '') cells[i] = val;
      next = i + 1;
    }
    total += cells.length;
    if (total > MAX_CELLS) throw new Error('The sheet is too large to import (more than 5 million cells). Copy just the rows you need into a new workbook.');
    out.push(Array.from(cells, (x) => x ?? ''));
    const rn = Number(r.getAttribute('r'));
    numbers?.push(Number.isInteger(rn) && rn > 0 ? rn : (numbers.at(-1) ?? 0) + 1);
  }
  return out;
}

/** Built-in Excel number formats that show a date (14-17, 22, 27-36, 50-58); 18-21 and 45-47 are times only. */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** The cell styles (indexes into cellXfs) whose number format shows a date. */
export function xlsxDateStyles(stylesXml: string): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = /\bnumFmtId="(\d+)"/.exec(m[0])?.[1];
    const code = /\bformatCode="([^"]*)"/.exec(m[0])?.[1];
    if (id && code !== undefined) custom.set(Number(id), code.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  }
  // A custom format is a date when, outside quoted text, [colour] parts and escaped characters, it has d or y.
  const isDate = (code: string) => /[dy]/i.test(code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, ''));
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? '';
  let i = 0;
  for (const m of xfs.matchAll(/<xf\b[^>]*>/g)) {
    const id = Number(/\bnumFmtId="(\d+)"/.exec(m[0])?.[1] ?? 0);
    if (BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDate(custom.get(id)!))) out.add(i);
    i++;
  }
  return out;
}

export async function readTable(file: File): Promise<Table> {
  let rows: string[][];
  const nums: number[] = [];
  if (/\.xlsx$/i.test(file.name)) rows = readXlsx(new Uint8Array(await file.arrayBuffer()), nums);
  else if (/\.xls$/i.test(file.name)) throw new Error('Old .xls files are not supported. Save the sheet as .xlsx or .csv in Excel.');
  else rows = parseCsv(await file.text());
  // Blank rows are left out; each row keeps its number in the sheet (to name it in messages).
  const numbered = rows.map((r, i) => ({ r: r.map((c) => String(c ?? '').trim()), n: nums[i] ?? i + 1 })).filter((x) => x.r.some(Boolean));
  rows = numbered.map((x) => x.r);
  if (rows.length < 2) throw new Error('The sheet needs a header row and at least one data row.');
  let width = 0;
  for (const r of rows) if (r.length > width) width = r.length;
  if (width > MAX_COLS) throw new Error(`The sheet has more than ${MAX_COLS} columns; it may be damaged.`);
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '');
  return { headers: pad(rows[0]).map((h, i) => h || `Column ${i + 1}`), rows: rows.slice(1).map(pad), rowNumbers: numbered.slice(1).map((x) => x.n) };
}

/* ------------------------------------------------------------------ */
/*  Mapping and matching                                               */
/* ------------------------------------------------------------------ */

export type FieldKey = 'id' | 'name' | 'type' | 'model' | 'ip' | 'mac' | 'serial' | 'assetTag' | 'location' | 'powerW' | 'notes'
  | 'status' | 'purchaseDate' | 'warrantyEnd' | 'endOfLife' | 'weightLb';

export const FIELDS: { key: FieldKey; label: string; aliases: string[] }[] = [
  { key: 'id', label: 'RackDraw ID', aliases: ['rackdraw id', 'netcraft id', 'id', 'device id'] },
  { key: 'name', label: 'Name / hostname', aliases: ['name', 'hostname', 'host name', 'device', 'device name', 'computer name'] },
  { key: 'type', label: 'Type (for new devices)', aliases: ['type', 'device type', 'stencil', 'category'] },
  { key: 'model', label: 'Model', aliases: ['model', 'product', 'model number'] },
  { key: 'ip', label: 'Management IP', aliases: ['ip', 'ip address', 'management ip', 'mgmt ip', 'ipv4', 'address'] },
  { key: 'mac', label: 'MAC address', aliases: ['mac', 'mac address', 'mac addr'] },
  { key: 'serial', label: 'Serial number', aliases: ['serial', 'serial number', 'serial no', 's/n', 'sn', 'service tag'] },
  { key: 'assetTag', label: 'Asset tag', aliases: ['asset tag', 'asset', 'tag', 'asset number', 'asset #'] },
  { key: 'location', label: 'Location', aliases: ['location', 'room', 'site', 'closet'] },
  { key: 'powerW', label: 'Power (W)', aliases: ['power', 'power (w)', 'watts', 'power w', 'wattage'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comments', 'description'] },
  { key: 'status', label: 'Status', aliases: ['status', 'state'] },
  { key: 'purchaseDate', label: 'Purchased', aliases: ['purchased', 'purchase date', 'bought', 'install date', 'installed'] },
  { key: 'warrantyEnd', label: 'Warranty ends', aliases: ['warranty ends', 'warranty end', 'warranty', 'warranty expiry', 'warranty expiration', 'support ends'] },
  { key: 'endOfLife', label: 'End of life', aliases: ['end of life', 'eol', 'end of support', 'eos'] },
  { key: 'weightLb', label: 'Weight (lb)', aliases: ['weight', 'weight (lb)', 'weight lb', 'lbs'] },
];

/* ------------------------------------------------------------------ */
/*  Dates                                                              */
/* ------------------------------------------------------------------ */

/** How a date like 02/03/2026 is read: 2 March (day first) or February 3 (month first). */
export type DateOrder = 'dmy' | 'mdy';

const pad2 = (n: number) => String(n).padStart(2, '0');
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** YYYY-MM-DD when it is a real day (no 2026-02-30), else ''. */
function ymd(y: number, m: number, d: number): string {
  if (!(Number.isInteger(y) && y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m))) return '';
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** An Excel date serial (days since 1899-12-30; the 1904 system on old Mac workbooks) as YYYY-MM-DD, or ''. */
export function excelSerialDate(n: number, date1904 = false): string {
  if (!Number.isFinite(n) || n < 1 || n >= 2958466) return '';
  const d = new Date(Date.UTC(1899, 11, 30) + (Math.floor(n) + (date1904 ? 1462 : 0)) * 86_400_000);
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NUMERIC_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:$|[T\s,])/;
const fullYear = (y: string) => (y.length === 2 ? (Number(y) < 70 ? 2000 : 1900) + Number(y) : Number(y));

/**
 * A date as a spreadsheet or a person writes it, as YYYY-MM-DD; '' when it can't be read or isn't a real day.
 * ISO dates keep the day written (a time or time zone after it never moves it), a 5-digit number is an Excel serial,
 * 31/12/2026 and 12/31/2026 are clear, and a date that could be either (02/03/2026) is read in `order`.
 */
export function parseDateText(text: string, order: DateOrder = 'mdy'): string {
  const t = text.trim();
  if (!t) return '';
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/.exec(t);
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]));
  if (/^\d{5}(\.\d+)?$/.test(t)) return excelSerialDate(Number(t));
  m = NUMERIC_DATE.exec(t);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]), y = fullYear(m[3]);
    const dayFirst = a > 12 ? true : b > 12 ? false : order === 'dmy';
    return dayFirst ? ymd(y, b, a) : ymd(y, a, b);
  }
  // With a month name: "March 1, 2027", "1 Mar 2027", "15-Mar-25", "Tue Mar 15 2025".
  let month = 0, day = 0, year = 0;
  for (const w of t.toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1').split(/[\s,./-]+/).filter(Boolean)) {
    if (/^\d{1,2}:\d{2}/.test(w)) break; // a time: the date came before it
    if (/^[a-z]{3,}$/.test(w)) {
      const i = MONTH_NAMES.findIndex((n) => n.startsWith(w));
      if (i >= 0 && !month) month = i + 1;
    } else if (/^\d{4}$/.test(w) && !year) year = Number(w);
    else if (/^\d{1,2}$/.test(w)) {
      if (!day) day = Number(w);
      else if (!year) year = fullYear(w.padStart(2, '0'));
    } else return '';
  }
  return month && day && year ? ymd(year, month, day) : '';
}

/**
 * Which way the numeric dates in a sheet are written: a day over 12 in the first place (31/12/2026) means day first,
 * in the second place month first. No answer when the sheet has neither, or both. `ambiguous` counts the dates that
 * could be either.
 */
export function detectDateOrder(values: string[]): { order?: DateOrder; ambiguous: number } {
  let dmy = 0, mdy = 0, ambiguous = 0;
  for (const v of values) {
    const m = NUMERIC_DATE.exec(v.trim());
    if (!m) continue;
    const a = Number(m[1]), b = Number(m[2]);
    if (a > 12 && b <= 12) dmy++;
    else if (b > 12 && a <= 12) mdy++;
    else if (a !== b && a <= 12 && b <= 12) ambiguous++;
  }
  return { order: dmy && !mdy ? 'dmy' : mdy && !dmy ? 'mdy' : undefined, ambiguous };
}

/** The way this computer writes dates (day or month first). */
export function localDateOrder(locale?: string): DateOrder {
  try {
    const parts = new Intl.DateTimeFormat(locale).formatToParts(new Date(2000, 0, 31));
    const d = parts.findIndex((p) => p.type === 'day'), mo = parts.findIndex((p) => p.type === 'month');
    return d >= 0 && mo >= 0 && d < mo ? 'dmy' : 'mdy';
  } catch {
    return 'mdy';
  }
}

/* ------------------------------------------------------------------ */
/*  Cells                                                              */
/* ------------------------------------------------------------------ */

const DATE_FIELDS = new Set<FieldKey>(['purchaseDate', 'warrantyEnd', 'endOfLife']);

/** A cell as the device field wants it: numbers, a known status, dates as YYYY-MM-DD; '' when it can't be read. */
export function normalizeCell(f: FieldKey, v: string, order: DateOrder = 'mdy'): string {
  const t = v.trim();
  if (!t) return '';
  if (f === 'powerW' || f === 'weightLb') { const n = parseMeasureText(t, f === 'powerW' ? 'W' : 'lb'); return n === undefined ? '' : String(n); }
  if (f === 'status') return DEVICE_STATUSES.find((s) => s.value === t.toLowerCase() || s.label.toLowerCase() === t.toLowerCase())?.value ?? '';
  if (DATE_FIELDS.has(f)) return parseDateText(t, order);
  return t;
}

/**
 * Text as it was before the export's Excel formula guard (csv.ts adds a leading apostrophe to "-48 VDC", "=x",
 * "@home"…, and Excel keeps it as a character when it opens a CSV): one apostrophe before = + - @ is taken off.
 */
export const unguardCell = (v: string) => (/^'(?='*[=+\-@\t\r])/.test(v) ? v.slice(1) : v);

/* ------------------------------------------------------------------ */
/*  The client's own fields (Define Shape Data, My fields)             */
/* ------------------------------------------------------------------ */

/** A column imported into one of the client's own fields (col -1 = not imported). */
export interface CustomColumn { label: string; col: number; def?: FieldDef }

/** DataLink.columns key for one of the client's own fields. */
export const CUSTOM_KEY = 'field:';
const labelKey = (s: string) => s.trim().toLowerCase();

/** The client's own fields: Define Shape Data first, then the labels typed on devices (My fields), once each. */
export function customFieldLabels(p: Project): { label: string; def?: FieldDef }[] {
  const out = new Map<string, { label: string; def?: FieldDef }>();
  for (const d of p.fieldDefs ?? []) if (d.label.trim() && !out.has(labelKey(d.label))) out.set(labelKey(d.label), { label: d.label.trim(), def: d });
  for (const pg of p.pages) {
    for (const n of pg.nodes) {
      if (n.type !== 'device') continue;
      for (const f of (n as DeviceNode).data.extraFields ?? []) if (f.label.trim() && !out.has(labelKey(f.label))) out.set(labelKey(f.label), { label: f.label.trim() });
    }
  }
  return [...out.values()];
}

/** A cell as one of the client's fields wants it (a number, a date, Yes / No, a pick-list choice); '' when unreadable. */
export function normalizeCustom(def: FieldDef | undefined, v: string, order: DateOrder = 'mdy'): string {
  const t = v.trim();
  if (!t || !def) return t;
  if (def.type === 'number') { const n = parseNumberText(t); return n === undefined ? '' : String(n); }
  if (def.type === 'date') return parseDateText(t, order);
  if (def.type === 'yesno') return /^(y|yes|true|1|x|\u2713)$/i.test(t) ? 'Yes' : /^(n|no|false|0)$/i.test(t) ? 'No' : '';
  if (def.type === 'list') return def.options?.find((o) => o.toLowerCase() === t.toLowerCase()) ?? t;
  return t;
}

const extraOf = (d: DeviceData, label: string) => d.extraFields?.find((f) => labelKey(f.label) === labelKey(label))?.value ?? '';
function withExtra(list: ExtraField[] | undefined, label: string, value: string): ExtraField[] {
  const k = labelKey(label);
  return list?.some((f) => labelKey(f.label) === k) ? list.map((f) => (labelKey(f.label) === k ? { ...f, value } : f)) : [...(list ?? []), { label, value }];
}

/* ------------------------------------------------------------------ */
/*  Matching                                                           */
/* ------------------------------------------------------------------ */

/** Fields that can identify a device. */
export const MATCH_KEYS: FieldKey[] = ['id', 'name', 'assetTag', 'serial', 'ip', 'mac'];

/** Column index per field (-1 = not imported), guessed from header names. */
export type Mapping = Record<FieldKey, number>;

const norm = (s: string) => s.toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();

export function autoMap(headers: string[]): Mapping {
  const h = headers.map(norm);
  const m = {} as Mapping;
  for (const f of FIELDS) m[f.key] = h.findIndex((x) => f.aliases.includes(x));
  return m;
}

/**
 * The columns for the client's own fields: a column with the field's name that no device field uses, or (on Refresh)
 * the column it was linked to.
 */
export function autoMapCustom(p: Project, headers: string[], m: Mapping, names?: Record<string, string>): CustomColumn[] {
  const h = headers.map(norm);
  const used = new Set(Object.values(m).filter((i) => i >= 0));
  return customFieldLabels(p).map(({ label, def }) => {
    const linked = names?.[CUSTOM_KEY + label];
    const col = linked !== undefined ? (linked ? h.indexOf(norm(linked)) : -1) : h.findIndex((x, i) => !used.has(i) && x === norm(label));
    return { label, def, col };
  });
}

/** Converts a header-index mapping to header names (stable if columns move) and back. */
export const mappingToNames = (m: Mapping, headers: string[], custom: CustomColumn[] = []): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(m).map(([k, i]) => [k, i >= 0 ? headers[i] : ''])),
  ...Object.fromEntries(custom.map((c) => [CUSTOM_KEY + c.label, c.col >= 0 ? headers[c.col] : ''])),
});
export const mappingFromNames = (names: Record<string, string>, headers: string[]): Mapping => {
  const h = headers.map(norm);
  const m = {} as Mapping;
  for (const f of FIELDS) m[f.key] = names[f.key] ? h.indexOf(norm(names[f.key])) : -1;
  return m;
};

/** Linked columns (Refresh) that the sheet no longer has, e.g. "Name" renamed to "Hostname". */
export function missingColumns(names: Record<string, string>, headers: string[]): { field: string; column: string }[] {
  const h = new Set(headers.map(norm));
  const label = (k: string) => (k.startsWith(CUSTOM_KEY) ? k.slice(CUSTOM_KEY.length) : FIELDS.find((f) => f.key === k)?.label ?? k);
  return Object.entries(names).filter(([, col]) => col && !h.has(norm(col))).map(([k, column]) => ({ field: label(k), column }));
}

function deviceValue(d: DeviceNode, key: FieldKey): string {
  if (key === 'id') return d.id;
  if (key === 'status') return d.data.status ?? 'active'; // no status is "active" (as Shape Data and the export show it)
  const v = d.data[key as keyof DeviceData];
  return v == null ? '' : String(v);
}

const matchNorm = (key: FieldKey, v: string) => (key === 'mac' ? v.toLowerCase().replace(/[^0-9a-f]/g, '') : norm(v));
/** The IPs in an IP field ("10.0.0.2/24, 192.168.1.2"), without their prefix length. */
const ipsOf = (v: string) => [...new Set(v.split(/[\s,;]+/).map((x) => x.replace(/\/\d{1,3}$/, '').toLowerCase()).filter(Boolean))];
/** Values to match a cell by: each IP of an IP field, else the one normalised value. */
const matchKeys = (key: FieldKey, v: string): string[] => {
  if (key === 'ip') return ipsOf(v);
  const k = matchNorm(key, v);
  return k ? [k] : [];
};

/** `a` (the sheet's) says nothing new about `b` (the device's): the same IPs, MAC or number written another way. */
function sameValue(f: FieldKey, a: string, b: string): boolean {
  if (NUMERIC.has(f)) return Number(a) === Number(b);
  // A sheet that lists one of a device's IPs (or the IP without its /24) has nothing new to say about them.
  if (f === 'ip') { const y = ipsOf(b); return ipsOf(a).every((ip) => y.includes(ip)); }
  if (f === 'mac') { const x = matchNorm('mac', a); return !!x && x === matchNorm('mac', b); }
  return a === b || excelMangled(a, b);
}

/**
 * A value Excel changed when the CSV was opened and saved there, not a real edit: a long number shown as
 * "1.23457E+15" (serial 1234567890123456), or leading zeros dropped ("00123" → "123"). The current value is kept.
 */
export function excelMangled(sheet: string, current: string): boolean {
  const s = sheet.trim(), c = current.trim();
  if (!c || !/^\d+$/.test(c)) return false;
  if (/^\d+$/.test(s) && /^0+\d/.test(c) && c.replace(/^0+(?=\d)/, '') === s) return true;
  const m = s.match(/^(\d)(?:[.,](\d+))?E\+?(\d+)$/i);
  if (!m) return false;
  const digits = m[1] + (m[2] ?? '');
  // The shown digits are the current value's leading digits, rounded, and the exponent gives its length.
  if (Number(m[3]) !== c.length - 1) return false;
  const lead = Math.round(Number(`${c.slice(0, digits.length)}.${c.slice(digits.length)}`));
  return String(lead) === digits || c.startsWith(digits);
}

export interface PlannedChange {
  /** 'extra': one of the client's own fields, named by `label`. */
  field: FieldKey | 'extra';
  label?: string;
  from: string;
  to: string;
}
export interface PlannedUpdate {
  nodeId: string;
  name: string;
  changes: PlannedChange[];
}
export interface PlannedCreate {
  data: Partial<DeviceData> & { name: string };
  type: string;
}
export interface ImportPlan {
  updates: PlannedUpdate[];
  unchanged: number;
  creates: PlannedCreate[];
  skipped: { row: number; reason: string }[];
  /** Cells that couldn't be read (a date, number or status), so they were left out: row, field name and the text. */
  unreadable: { row: number; field: string; value: string }[];
}

export interface PlanOptions {
  /** How dates that could be either way (02/03/2026) are read. */
  dateOrder?: DateOrder;
  /** Columns for the client's own fields. */
  custom?: CustomColumn[];
}

const EDITABLE: FieldKey[] = ['name', 'model', 'ip', 'mac', 'serial', 'assetTag', 'location', 'powerW', 'notes', 'status', 'purchaseDate', 'warrantyEnd', 'endOfLife', 'weightLb'];
const NUMERIC = new Set<FieldKey>(['powerW', 'weightLb']);
const LABELS = Object.fromEntries(FIELDS.map((f) => [f.key, f.label])) as Record<FieldKey, string>;

/**
 * Works out what an import would do. Empty cells never erase existing values, so a sheet with only a few
 * columns filled in is safe to apply.
 */
export function planImport(p: Project, t: Table, m: Mapping, matchKey: FieldKey, createMissing: boolean, opts: PlanOptions = {}): ImportPlan {
  const order = opts.dateOrder ?? 'mdy';
  const custom = (opts.custom ?? []).filter((c) => c.col >= 0 && c.label.trim());
  const devices = allDevices(p);
  const index = new Map<string, DeviceNode[]>();
  for (const d of devices) {
    for (const k of matchKeys(matchKey, deviceValue(d, matchKey))) {
      const list = index.get(k) ?? [];
      if (!list.includes(d)) index.set(k, [...list, d]);
    }
  }
  const plan: ImportPlan = { updates: [], unchanged: 0, creates: [], skipped: [], unreadable: [] };
  const seen = new Set<string>();
  const seenNew = new Set<string>();
  const cell = (row: string[], k: FieldKey) => (m[k] >= 0 ? unguardCell(row[m[k]] ?? '') : '');
  const customCell = (row: string[], c: CustomColumn) => unguardCell(row[c.col] ?? '').trim();

  t.rows.forEach((row, i) => {
    const rowNo = t.rowNumbers?.[i] ?? i + 2; // the row as the spreadsheet numbers it
    /** Each field's value as the device wants it; a cell that can't be read is noted and left out. */
    const read = (f: FieldKey) => {
      const raw = cell(row, f).trim();
      const v = normalizeCell(f, raw, order);
      if (raw && !v) plan.unreadable.push({ row: rowNo, field: LABELS[f], value: raw });
      return v;
    };
    const readCustom = (c: CustomColumn) => {
      const raw = customCell(row, c);
      const v = normalizeCustom(c.def, raw, order);
      if (raw && !v) plan.unreadable.push({ row: rowNo, field: c.label, value: raw });
      return v;
    };
    const keys = matchKeys(matchKey, cell(row, matchKey));
    // A row with no match value can still be a new device (e.g. a row added to an exported list, with no ID yet).
    if (!keys.length && !(createMissing && cell(row, 'name').trim())) { plan.skipped.push({ row: rowNo, reason: 'no value in the match column' }); return; }
    const hits = [...new Set(keys.flatMap((k) => index.get(k) ?? []))];
    if (hits.length > 1) { plan.skipped.push({ row: rowNo, reason: `matches ${hits.length} devices` }); return; }
    if (!hits.length) {
      const name = cell(row, 'name').trim() || cell(row, matchKey).trim();
      if (!createMissing) { plan.skipped.push({ row: rowNo, reason: `no device "${cell(row, matchKey)}"` }); return; }
      // The same new device twice in the sheet is added once.
      const dup = keys.length ? `${matchKey}:${keys[0]}` : `name:${norm(name)}`;
      if (seenNew.has(dup)) { plan.skipped.push({ row: rowNo, reason: `"${name}" appears twice in the sheet` }); return; }
      seenNew.add(dup);
      const data: PlannedCreate['data'] = { name };
      for (const f of EDITABLE) {
        const v = f === 'name' ? '' : read(f);
        if (v) (data as Record<string, unknown>)[f] = NUMERIC.has(f) ? Number(v) : v;
      }
      for (const c of custom) {
        const v = readCustom(c);
        if (v) data.extraFields = withExtra(data.extraFields, c.label, v);
      }
      plan.creates.push({ data, type: cell(row, 'type').trim() });
      return;
    }
    const d = hits[0];
    if (seen.has(d.id)) { plan.skipped.push({ row: rowNo, reason: `"${d.data.name}" appears twice in the sheet` }); return; }
    seen.add(d.id);
    const changes: PlannedChange[] = [];
    for (const f of EDITABLE) {
      const to = read(f);
      if (!to) continue;
      const from = deviceValue(d, f);
      if (!sameValue(f, to, from)) changes.push({ field: f, from, to });
    }
    for (const c of custom) {
      const to = readCustom(c);
      const from = extraOf(d.data, c.label);
      if (to && to !== from && !excelMangled(to, from)) changes.push({ field: 'extra', label: c.label, from, to });
    }
    if (changes.length) plan.updates.push({ nodeId: d.id, name: d.data.name, changes });
    else plan.unchanged++;
  });
  return plan;
}

/** A device's data with an import's changes made (numbers as numbers, the client's own fields by name). */
export function applyImportChanges(data: DeviceData, changes: PlannedChange[]): DeviceData {
  const out = { ...data };
  for (const c of changes) {
    if (c.field === 'extra') { if (c.label) out.extraFields = withExtra(out.extraFields, c.label, c.to); }
    else (out as Record<string, unknown>)[c.field] = NUMERIC.has(c.field) ? Number(c.to) : c.to;
  }
  return out;
}

/** Common names for kinds of device in asset lists. */
const TYPE_ALIASES: Record<string, string> = {
  ap: 'access-point', wap: 'access-point', 'wireless ap': 'access-point', 'wifi ap': 'access-point', 'wi fi ap': 'access-point', 'access point': 'access-point',
  switch: 'switch-24', 'network switch': 'switch-24', 'poe switch': 'switch-24-poe', 'core switch': 'switch-core-24sfp',
  pc: 'workstation', desktop: 'workstation', computer: 'workstation', 'desktop pc': 'workstation',
  printer: 'printer', 'network printer': 'printer', mfp: 'printer', copier: 'printer',
  fw: 'firewall', utm: 'firewall', 'ip phone': 'phone', phone: 'phone', tv: 'display', notebook: 'laptop',
};
/** The same names found as whole words in a longer type ("Lobby AP", "HP network printer"). */
const TYPE_WORDS: [RegExp, string][] = [
  [/\b(ap|aps|wap|access points?)\b/, 'access-point'],
  [/\b(core|aggregation|distribution) switch\b/, 'switch-core-24sfp'],
  [/\bswitch(es)?\b/, 'switch-24'],
  [/\b(firewall|fw|utm)\b/, 'firewall'],
  [/\b(printer|mfp|copier|plotter)\b/, 'printer'],
  [/\b(laptop|notebook)\b/, 'laptop'],
  [/\b(desktop|pc|computer|workstation|thin client)\b/, 'workstation'],
  [/\b(server|hypervisor)\b/, 'server'],
  [/\b(router|gateway)\b/, 'router'],
  [/\b(phone|handset)\b/, 'phone'],
  [/\b(camera|cctv)\b/, 'camera'],
  [/\b(tv|display)\b/, 'display'],
];

/**
 * The stencil for a sheet's Type: the stencil with that name (or id), a common name ("AP", "Desktop"), a stencil whose
 * name starts with the type ("Wi-Fi router"), the common name as a word in the type ("Lobby AP"), or a stencil whose
 * name has every word of the type; `fallback` when none fits. Whole words only: "AP" is not part of "Laptop".
 */
export function stencilForType(type: string, stencils: Pick<StencilDef, 'id' | 'name'>[], fallback: string): string {
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const tw = words(type);
  if (!tw.length) return fallback;
  const phrase = tw.join(' ');
  const has = (id?: string) => (id && stencils.some((s) => s.id === id) ? id : undefined);
  const shortest = (list: Pick<StencilDef, 'id' | 'name'>[]) => list.sort((a, b) => a.name.length - b.name.length)[0]?.id;
  return stencils.find((s) => words(s.name).join(' ') === phrase || s.id.toLowerCase() === type.trim().toLowerCase())?.id
    ?? has(TYPE_ALIASES[phrase])
    ?? shortest(stencils.filter((s) => words(s.name).slice(0, tw.length).join(' ') === phrase))
    ?? has(TYPE_WORDS.find(([re]) => re.test(phrase))?.[1])
    ?? shortest(stencils.filter((s) => { const sw = words(s.name); return tw.every((w) => sw.includes(w)); }))
    ?? fallback;
}

/** One flat sheet of every device, with the RackDraw ID so edits can be matched back exactly. */
export function deviceListRows(p: Project, stencilName: (id: string) => string): string[][] {
  const own = customFieldLabels(p).map((c) => c.label);
  const head = ['RackDraw ID', 'Page', 'Name', 'Type', 'Model', 'IP', 'MAC', 'Serial', 'Asset tag', 'Location', 'Power (W)', 'Notes', 'Status', 'Purchased', 'Warranty ends', 'End of life', 'Weight (lb)', ...own];
  const rows = p.pages.flatMap((pg) =>
    pg.nodes.filter((n): n is DeviceNode => n.type === 'device').map((n) => [
      n.id, pg.name, n.data.name, stencilName(n.data.stencilId), n.data.model ?? '', n.data.ip ?? '', n.data.mac ?? '',
      n.data.serial ?? '', n.data.assetTag ?? '', n.data.location ?? '', n.data.powerW == null ? '' : String(n.data.powerW), n.data.notes ?? '',
      n.data.status ?? 'active', n.data.purchaseDate ?? '', n.data.warrantyEnd ?? '', n.data.endOfLife ?? '', n.data.weightLb == null ? '' : String(n.data.weightLb),
      ...own.map((label) => extraOf(n.data, label)),
    ]),
  );
  return [head, ...rows];
}
