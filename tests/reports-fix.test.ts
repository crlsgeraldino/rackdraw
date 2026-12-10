/** Reports and exports (PDF, print, Word, PowerPoint, web page, CSV): the fixes of the f07 / f02 / f13 / f11 / f16 pass. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { clipLines, exportPdf, pageSheetTitle, pdfText, reportAccessLines, reportContacts, reportCsvRows, svgWithPicture } from '../src/lib/export';
import { exportWordReport } from '../src/lib/wordReport';
import { pageHasSheet, pageSheetNumber } from '../src/lib/docSet';
import { pageLegend } from '../src/lib/pageLegend';
import { csvOf, tsvOf } from '../src/lib/csv';
import { compactSvgMarkup, compactSvgDataUrl } from '../src/lib/webPage';
import { fitTitle } from '../src/lib/pptx';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, Page, Project } from '../src/lib/types';

const stencil = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): AppNode => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as AppNode;
const note = (id: string): AppNode => ({ id, type: 'note', position: { x: 0, y: 0 }, data: { text: 'x' } }) as unknown as AppNode;
const cable = (id: string, a: string, b: string, data: Record<string, unknown>): CableEdge => ({ id, type: 'cable', source: a, sourceHandle: 'P1', target: b, targetHandle: 'NIC1', data }) as CableEdge;
const page = (id: string, nodes: AppNode[], extra: Partial<Page> = {}): Page => ({ id, name: id, kind: 'network', nodes, edges: [], ...extra });
const project = (pages: Page[], extra: Partial<Project> = {}): Project => ({ id: 'p', name: 'Acme', activePageId: pages[0].id, createdAt: 0, updatedAt: 0, pages, ...extra }) as Project;

test('PDF text: Windows-1252 signs kept, accents dropped only where the font lacks them, Greek and Cyrillic transliterated', () => {
  assert.equal(pdfText('Zbigniew Łukasz, Łódź'), 'Zbigniew Lukasz, Lódz'); // ó is in the font
  assert.equal(pdfText('Café € 12 ™ Œuvre “q” – —'), 'Café € 12 ™ Œuvre “q” – —');
  assert.equal(pdfText('Ŝ ź Ş ğ İ ı č ř'), 'S z S g I i c r');
  assert.equal(pdfText('SN-Ω-123'), 'SN-?-123'); // an identifier is not changed into another real-looking one
  assert.equal(pdfText('75 Ω'), '75 Ohm');
  assert.equal(pdfText('10 \u2126'), '10 Ohm');
  assert.equal(pdfText('Москва, Київ'), 'Moskva, Kiyiv');
  assert.equal(pdfText('Αθήνα'), 'Athina');
  assert.equal(pdfText('a → b ≈ c'), 'a -> b ~ c');
  assert.equal(pdfText('東京'), '??');
});

test('an empty page does not use up a sheet number; a Logical page (drawn from data) has a sheet', () => {
  const p = project([page('a', [note('1')]), page('b', []), page('c', [note('2')]), { id: 'lg', name: 'L', kind: 'logical', nodes: [], edges: [] }]);
  assert.equal(pageSheetNumber(p, p.pages[2]), 'NW-02');
  assert.equal(pageSheetNumber(p, p.pages[1]), 'NW-02'); // the empty page itself shows the number it would take
  assert.ok(pageHasSheet(p.pages[3]));
  assert.ok(!pageHasSheet(p.pages[1]));
});

test('a one-page floor plan is titled "Floor plan", not "Network diagram"', () => {
  const p = project([page('f', [note('1')], { kind: 'floorplan' })]);
  assert.equal(pageSheetTitle(p, p.pages[0]), 'Floor plan');
});

test('the legend leaves out cables on hidden layers, and in print on non-printing layers', () => {
  const pg: Page = { ...page('pg', [dev('sw', 'switch-24-poe'), dev('a', 'server'), dev('b', 'server')]), edges: [cable('1', 'sw', 'a', { cable: 'Fiber', layer: 'L1' }), cable('2', 'sw', 'b', { cable: 'Cat6' })] };
  const hidden = project([pg], { layers: [{ id: 'L1', name: 'Fiber', visible: false }] });
  assert.deepEqual(pageLegend(hidden, pg, stencil).find((g) => g.title === 'Cables')!.items.map((i) => i.label), ['Cat6']);
  const noPrint = project([pg], { layers: [{ id: 'L1', name: 'Fiber', visible: true, print: false }] });
  // On screen a non-printing layer is still drawn, so its cables stay in the canvas legend.
  assert.deepEqual(pageLegend(noPrint, pg, stencil).find((g) => g.title === 'Cables')!.items.map((i) => i.label).sort(), ['Cat6', 'Fiber']);
  assert.deepEqual(pageLegend(noPrint, pg, stencil, { print: true }).find((g) => g.title === 'Cables')!.items.map((i) => i.label), ['Cat6']);
});

test('site access and contact notes: alarm and lockbox codes are taken out of the reports and CSV', () => {
  const p = project([page('a', [])], {
    access: { alarm: 'Alarm code 4471, panel by the back door', keys: 'Lockbox code: 9182', parking: 'Behind the building' },
    contacts: [{ id: 'c', name: 'Jo', notes: 'Gate code 5566' }],
  });
  const acc = reportAccessLines(p);
  assert.ok(!JSON.stringify(acc).includes('4471') && !JSON.stringify(acc).includes('9182'), JSON.stringify(acc));
  assert.ok(acc.some(([, v]) => v.includes('back door')));
  assert.ok(!reportContacts(p)[0][5].includes('5566'));
  const csv = csvOf(reportCsvRows(p));
  assert.ok(csv.includes('"CONTACTS"') && csv.includes('"SITE ACCESS"') && !csv.includes('9182'));
});

test('the CSV has contacts and renewals, and Copy for Excel guards formulas', () => {
  const p = project([page('a', [dev('d', 'server', { name: '=HYPERLINK("http://x")' })])], { renewals: [{ id: 'r', kind: 'Domain', name: 'acme.com', expires: '2030-01-01' }], contacts: [{ id: 'c', name: 'Jo' }] });
  const csv = csvOf(reportCsvRows(p));
  assert.ok(csv.includes('"RENEWALS"') && csv.includes('acme.com'));
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`));
  assert.equal(tsvOf([['=1+1', '-48 VDC', '-5', 'a\tb']]), "'=1+1\t'-48 VDC\t-5\ta b");
});

test('the SVG picture export has no foreignObject (Office shows those as an empty box)', () => {
  const u = svgWithPicture('data:image/png;base64,AAAA', 800, 500);
  const svg = decodeURIComponent(u.slice(u.indexOf(',') + 1));
  assert.ok(!svg.includes('foreignObject') && svg.includes('<image') && svg.includes('viewBox="0 0 800 500"'));
});

test('web page pictures: shared styles go into one rule per tag, and every element keeps the same values', () => {
  const props = (extra: string) => `display: block; color: rgb(0, 0, 0); font-family: &quot;Segoe UI&quot;, Arial; background-image: url(&quot;data:x;y&quot;); ${extra}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><foreignObject x="0" y="0" width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="${props('width: 10px;')}"><div style="${props('width: 20px;')}"><span style="${props('')}">a</span></div><div style="${props('width: 10px;')}"/></div></foreignObject></svg>`;
  const out = compactSvgMarkup(svg);
  assert.ok(out.length < svg.length);
  assert.match(out, /<style>foreignObject div\{[^}]*display:block/);
  // Each div: the rule's values, then its own inline ones, give what it had.
  const rule = Object.fromEntries(/foreignObject div\{([^}]*)\}/.exec(out)![1].split(/;(?![^(]*\))/).map((d) => [d.slice(0, d.indexOf(':')), d.slice(d.indexOf(':') + 1)]));
  assert.equal(rule.width, '10px');
  assert.match(out, /<div style="width: 20px">/);
  assert.equal(rule['background-image'], 'url(&quot;data:x;y&quot;)');
  // A lone span keeps its style inline.
  assert.match(out, /<span style="display: block/);
  const url = compactSvgDataUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  assert.equal(decodeURIComponent(url.slice(url.indexOf(',') + 1)), out);
  assert.ok(url.length < `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`.length / 2);
});

test('PowerPoint: a long slide title gets smaller (and is cut with … only when it would still not fit)', () => {
  const w = 12192000 - 2 * 365760;
  assert.equal(fitTitle('Network diagram', w, 26, 14).sizePt, 26);
  const long = fitTitle('Diagram: '.padEnd(90, 'x'), w, 26, 14);
  assert.ok(long.sizePt < 26 && long.sizePt >= 14 && !long.text.endsWith('…'));
  assert.ok(fitTitle('y'.repeat(300), w, 26, 14).text.endsWith('…'));
});

test('PDF title block values wrap to two lines and end in "..." rather than on a dangling colon', async () => {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt' });
  doc.setFontSize(7);
  const ls = clipLines(doc, 'Rack elevation: Rack A: Server closet on the second floor behind the kitchen', 60, 2);
  assert.equal(ls.length, 2);
  assert.ok(ls[1].endsWith('...') && !/:\.\.\.$/.test(ls[1]));
});

/** Runs exportPdf with jsPDF's text() and save() watched: what was written where, and the file. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
async function pdfRun(p: Project, drawPages = false) {
  const { jsPDF } = await import('jspdf');
  type Doc = InstanceType<typeof jsPDF>;
  type Loose = { text: (...a: unknown[]) => unknown; save: () => unknown };
  const out: { s: string; x: number; y: number; page: number; size: number }[] = [];
  let pages = 0, width = 0, height = 0;
  // Every new document gets its text() and save() watched.
  const hook = ['initialized', function (this: Doc) {
    watch(this);
  }];
  const watch = (doc: Doc) => {
    const w = doc as unknown as Loose;
    const text = w.text.bind(doc);
    w.text = (s: unknown, x: unknown, y: unknown, ...rest: unknown[]) => {
      const o = rest[0] as { lineHeightFactor?: number } | undefined;
      for (const [i, line] of (Array.isArray(s) ? s : [s]).entries()) out.push({ s: String(line), x: Number(x), y: Number(y) + i * doc.getFontSize() * (o?.lineHeightFactor ?? 1.15), page: doc.getCurrentPageInfo().pageNumber, size: doc.getFontSize() });
      return text(s, x, y, ...rest);
    };
    w.save = () => { pages = doc.getNumberOfPages(); width = doc.internal.pageSize.getWidth(); height = doc.internal.pageSize.getHeight(); return doc; };
  };
  const events = (jsPDF.API as unknown as { events: unknown[] }).events;
  events.push(hook);
  try {
    await exportPdf(p, async () => (drawPages ? { url: PNG, width: 800, height: 500 } : null));
  } finally {
    events.splice(events.indexOf(hook), 1);
  }
  return { out, pages, width, height };
}

test('PDF: long revision notes wrap without running into the next row; paper follows Page Setup', async () => {
  const long = 'A long revision note that goes on and on about what changed in the core switch room and the fibre runs to the IDFs, more than a line.';
  const p = project([page('a', [dev('d', 'server')], { setup: { paper: 'a4', landscape: false } })], {
    titleBlock: { show: true, revisions: [{ rev: 'A', date: '1/1/2026', note: 'First' }, { rev: 'B', date: '2/1/2026', note: 'Second' }, { rev: 'C', date: '3/1/2026', note: long }] },
  });
  const r = await pdfRun(p);
  assert.ok(Math.abs(r.width - 8.27 * 72) < 1 && Math.abs(r.height - 11.69 * 72) < 1, `${r.width}x${r.height}`);
  const idx = r.out.filter((t) => t.page === 2);
  const rowY = (s: string) => idx.find((t) => t.s === s)!.y;
  const noteLines = idx.filter((t) => t.y >= rowY('C') && t.y < rowY('B') && t.x > 100);
  assert.ok(noteLines.length >= 2, 'the note wraps');
  assert.ok(Math.max(...noteLines.map((t) => t.y)) + 9 <= rowY('B'), 'and the next row starts below it');
  // The newest revision is listed first.
  assert.ok(rowY('C') < rowY('B') && rowY('B') < rowY('A'));
});

test('PDF: with a titled border, the title block sits above the border strip; the legend below the top band', async () => {
  const pg: Page = { ...page('a', [dev('sw', 'switch-24-poe'), dev('x', 'server')]), edges: [cable('1', 'sw', 'x', { cable: 'Fiber' })] };
  const p = project([pg], { titleBlock: { show: true, cover: false }, display: { deviceColor: 'none', cableColor: 'type', showLegend: true, frame: 'engineer' } });
  const r = await pdfRun(p);
  const label = r.out.find((t) => t.s === 'CLIENT' && t.size === 6)!;
  // engineer: a 58 pt strip at the bottom of a 612 pt page.
  assert.ok(label.y < r.height - 58 - 6 - 30 + 10, `title block label at ${label.y}`);
  // Title banner: a 56 pt band at the top; the legend's headings go under it, not over its text.
  const banner = await pdfRun({ ...p, display: { ...p.display!, frame: 'banner' } }, true);
  const heading = banner.out.find((t) => t.s === 'CABLES')!;
  assert.ok(heading.y > 56, `legend heading at ${heading.y}`);
});

test('Word report: the current revision from the history, and compliance, data flows and revision history tables', async () => {
  const p = project([page('a', [])], {
    titleBlock: { revision: 'A', revisions: [{ rev: 'A', date: 'd', note: 'n' }, { rev: 'B', date: 'd', note: 'n' }, { rev: 'C', date: 'd', note: 'third' }] },
    vlans: [{ id: 'v', vlan: '10', name: 'Staff', scope: 'in' }],
    compliance: { framework: 'pci', flows: [{ id: 'f', name: 'Card data', from: '', to: '' }] },
    access: { alarm: 'Alarm: 4471' },
  } as Partial<Project>);
  const xml = strFromU8(unzipSync(await exportWordReport(p, async () => null))['word/document.xml']);
  assert.match(xml, /Revision<\/w:t>(?:(?!<\/w:tr>)[^])*<w:t[^>]*>C<\/w:t>/); // in the same row
  assert.ok(xml.includes('Data flows') && xml.includes('Revision history') && xml.includes('third') && xml.includes('Compliance scope'));
  assert.ok(!xml.includes('4471'));
});
