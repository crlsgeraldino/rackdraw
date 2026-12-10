/** Insert → PDF Floor Plan: a PDF page behind the active page at its printed size, with its printed scale. */
import { notify } from '@/components/MessageHost';
import { askText } from '@/components/PromptHost';
import { useDiagram } from '@/store/useDiagramStore';
import { openPdf, parsePrintedScale } from './pdfImport';
import { activePage } from './project';
import type { Page } from './types';
import { formatLength, realLength, sizeAtScale } from './units';

export async function insertPdfBackdrop(file: File): Promise<void> {
  const pdf = await openPdf(file);
  let pageNo = 1;
  if (pdf.pages > 1) {
    const answer = await askText(`"${file.name}" has ${pdf.pages} pages. Which page is the floor plan?`, '1');
    if (answer === null) return;
    pageNo = Math.min(pdf.pages, Math.max(1, Math.round(Number(answer)) || 1));
  }
  const r = await pdf.render(pageNo);
  const st = useDiagram.getState();
  const had = activePage(st.projects[st.currentId]).scale;
  st.setBackdrop(r.dataUrl, r.width, r.height, { width: r.paperWidth, height: r.paperHeight });
  // The scale (or the size) set below joins the insert's own undo step, so one Ctrl+Z takes the whole insert back
  // (unless something else was done in between).
  const steps = useDiagram.getState().past.length;
  const sameStep = () => { const now = useDiagram.getState(); return now.past.length === steps && now.currentId === st.currentId; };

  // The drawing is shown at its printed size, so the scale printed on it applies as it is.
  const inches = `${(r.paperWidth / 96).toFixed(1)} × ${(r.paperHeight / 96).toFixed(1)} in`;
  for (;;) {
    const answer = await askText(
      `Inserted page ${pageNo} of "${file.name}" at its printed size (${inches}).\n\n` +
      'What scale is it drawn at? Type it as printed on the plan, e.g. 1/8" = 1\', 1/4" = 1\', 1" = 10\' or 1:100.\n' +
      (had
        ? `This page already has a drawing scale (100 = ${realLength(100, had)}): the plan is sized to it, so it lines up with what is drawn, and the page scale stays as it is.\nLeave it empty to keep the plan at its printed size.`
        : 'Leave it empty to set the scale later (Design → Drawing Scale → Measure two points… on a known length).'),
      '',
    );
    if (answer === null || !answer.trim()) return;
    const scale = parsePrintedScale(answer);
    if (!scale) { notify(`"${answer}" isn't a scale RackDraw can read. Try 1/8" = 1' or 1:100.`); continue; }
    const now = useDiagram.getState();
    if (had) {
      // Real size of the sheet, shown at the page's own scale.
      const size = sizeAtScale(r.paperWidth * scale.perPx, r.paperHeight * scale.perPx, scale.unit, had);
      if (!size) { notify(`At this page's drawing scale the plan would be too small or too large to use, so it stays at its printed size. The page scale is unchanged.`); return; }
      const resize = (pg: Page): Page => ({ ...pg, nodes: pg.nodes.map((n) => (n.type === 'backdrop' ? { ...n, ...size } : n)) });
      now.editPage(resize, !sameStep());
      notify(`Plan sized to this page's drawing scale: the whole sheet is ${formatLength(r.paperWidth * scale.perPx, scale.unit)} wide in real life. The page scale is unchanged.`);
      return;
    }
    if (sameStep()) now.editPage((pg) => ({ ...pg, scale }), false);
    else now.setPageScale(scale);
    notify(`Page scale set: the whole sheet is ${formatLength((r.paperWidth * scale.perPx), scale.unit)} wide in real life.`);
    return;
  }
}
