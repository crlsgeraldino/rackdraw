/**
 * The client's documentation as a set of numbered sheets, the way finished as-built packages are delivered: every
 * sheet has a drawing number (NW-01 network diagrams, LG- logical, FP- floor plans, RK- racks, TB- tables), the set
 * has a revision history, and the PDF opens with a cover page and a sheet index.
 */
import type { Page, Project, Revision, TitleBlock } from './types';

export const SHEET_PREFIX = { network: 'NW', logical: 'LG', floorplan: 'FP', rack: 'RK', table: 'TB' } as const;

/**
 * Does a page get a sheet of its own in the reports (PDF, print, Word, slides)? Background pages print behind the pages
 * that use them, and an empty page is left out. A Logical network page is drawn from the client's data (its items
 * aren't stored on the page), so it always has a sheet.
 */
export const pageHasSheet = (pg: Pick<Page, 'kind' | 'nodes' | 'background'>) => !pg.background && (pg.nodes.length > 0 || pg.kind === 'logical');

/**
 * "NW-01": a page's drawing number, by its kind and its place among the client's pages of that kind that get a sheet
 * (an empty page left out of the reports doesn't use up a number; an empty page itself still shows the next one).
 */
export function pageSheetNumber(p: Pick<Project, 'pages'>, pg: Pick<Page, 'id' | 'kind'>): string {
  const same = p.pages.filter((x) => !x.background && x.kind === pg.kind && (x.id === pg.id || pageHasSheet(x)));
  const i = same.findIndex((x) => x.id === pg.id);
  return sheetNo(SHEET_PREFIX[pg.kind], i < 0 ? 1 : i + 1);
}

export const sheetNo = (prefix: string, n: number) => `${prefix}-${String(n).padStart(2, '0')}`;

/** The current revision: the last in the history, else the one typed in the title block. */
export function currentRevision(tb?: TitleBlock): string {
  const r = tb?.revisions;
  return r?.length ? r[r.length - 1].rev : tb?.revision ?? '';
}

/** The revision after `prev`: A → B, Z → AA, 0 → 1, 1.2 → 1.3, "Rev 3" → "Rev 4"; nothing yet → A. */
export function nextRevision(prev?: string): string {
  const p = (prev ?? '').trim();
  if (!p) return 'A';
  const num = p.match(/^(.*?)(\d+)$/);
  if (num) return `${num[1]}${Number(num[2]) + 1}`;
  const letters = p.match(/^(.*?)([A-Za-z]+)$/);
  if (letters) {
    const up = letters[2] === letters[2].toUpperCase();
    const chars = letters[2].toUpperCase().split('');
    let i = chars.length - 1;
    while (i >= 0 && chars[i] === 'Z') { chars[i] = 'A'; i--; }
    if (i < 0) chars.unshift('A');
    else chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1);
    const out = chars.join('');
    return `${letters[1]}${up ? out : out.toLowerCase()}`;
  }
  return `${p}.1`;
}

/** A new entry for the revision history: the next revision, today, by the title block's author. */
export function newRevision(tb: TitleBlock | undefined, note: string, today = new Date()): Revision {
  return { rev: nextRevision(currentRevision(tb)), date: today.toLocaleDateString(), by: tb?.author || undefined, note };
}
