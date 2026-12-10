/**
 * Numbers as people type them or spreadsheets write them: "1,200" (thousands), "12,5" (decimal comma),
 * "1.234,5" and "1,234.5", "1 200", and with a unit ("350 W", "350W", "0.4 kW", "12 lb", "5 kg").
 * Shared by the spreadsheet import and the Shape Data power / weight boxes.
 */

/** The number in `text` without a unit; undefined when it isn't one. */
export function parseNumberText(text: string): number | undefined {
  // Spaces (and no-break spaces) between digit groups: "1 200".
  let t = text.trim().replace(/(\d)[\s  ](?=\d)/g, '$1');
  if (!/^[+-]?(\d[\d.,]*|[.,]\d+)$/.test(t)) return undefined;
  const commas = (t.match(/,/g) ?? []).length;
  const dots = (t.match(/\./g) ?? []).length;
  const drop = (sep: string) => t.split(sep).join('');
  if (commas && dots) {
    // Both: the last one is the decimal separator.
    t = t.lastIndexOf(',') > t.lastIndexOf('.') ? drop('.').replace(',', '.') : drop(',');
  } else if (commas) {
    // "1,200" and "1,234,567" separate thousands; "12,5" and "0,250" are a decimal comma.
    t = /^[+-]?[1-9]\d{0,2}(,\d{3})+$/.test(t) ? drop(',') : commas === 1 ? t.replace(',', '.') : '';
  } else if (dots > 1) {
    // "1.234.567": dots between thousands.
    t = /^[+-]?[1-9]\d{0,2}(\.\d{3})+$/.test(t) ? drop('.') : '';
  }
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/**
 * A power in watts ("350", "350 W", "1,200 watts", "1.2 kW") or a weight in pounds ("12 lb", "12 lbs", "5 kg"):
 * undefined when it can't be read, is negative, or has another unit.
 */
export function parseMeasureText(text: string, unit: 'W' | 'lb'): number | undefined {
  const m = /^(.*?)\s*([a-z#]+\.?)?$/i.exec(text.trim());
  if (!m) return undefined;
  const n = parseNumberText(m[1]);
  if (n === undefined || n < 0) return undefined;
  const u = (m[2] ?? '').toLowerCase().replace(/\.$/, '');
  if (unit === 'W') {
    if (!u || u === 'w' || u === 'watt' || u === 'watts') return n;
    if (u === 'kw') return round(n * 1000, 2);
    return undefined;
  }
  if (!u || ['lb', 'lbs', 'pound', 'pounds', '#'].includes(u)) return n;
  if (u === 'kg' || u === 'kgs') return round(n * 2.20462, 2);
  return undefined;
}
