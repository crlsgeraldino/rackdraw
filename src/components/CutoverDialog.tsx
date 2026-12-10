'use client';

/*
 * Review → Cutover Plan (lib/cutover.ts): the job as a numbered work order with tick boxes, the way back, and Word or
 * CSV to take on site.
 */
import { useMemo, useState } from 'react';
import { csvOf } from '@/lib/csv';
import { CUTOVER_ORDER, cutoverPlan, rollbackSteps, SECTION_TITLES, type CutoverSection, type CutoverStep } from '@/lib/cutover';
import { writeDocx, type DocBlock } from '@/lib/docx';
import { downloadBlob, safeName } from '@/lib/export';
import { useEscape } from '@/lib/useEscape';
import { getStencil, useCurrentProject } from '@/store/useDiagramStore';

const ORDER: CutoverSection[] = CUTOVER_ORDER;

export function CutoverDialog({ onClose }: { onClose: () => void }) {
  useEscape(onClose);
  const project = useCurrentProject();
  const plan = useMemo(() => cutoverPlan(project, getStencil), [project]);
  const back = useMemo(() => rollbackSteps(plan), [plan]);
  const [done, setDone] = useState<Set<string>>(new Set());
  const work = plan.steps.some((s) => s.section !== 'prep');
  const numbered = useMemo(() => plan.steps.map((s, i) => ({ s, n: i + 1 })), [plan]);
  const title = `Cutover plan: ${project.name}${project.site ? ` (${project.site})` : ''}`;
  const c = plan.counts;
  const summary = [
    c.install && `${c.install} to mount`, c.move && `${c.move} cable${c.move === 1 ? '' : 's'} to move`, c.connect && `${c.connect} new cable${c.connect === 1 ? '' : 's'}`,
    c.disconnect && `${c.disconnect} to remove`, c.remove && `${c.remove} device${c.remove === 1 ? '' : 's'} to take out`,
  ].filter(Boolean).join(' · ');

  // A tick belongs to its step, not its number: an undo while the dialog is open renumbers the steps.
  const tick = (s: CutoverStep) => `${s.section}|${s.text}`;
  const toggle = (i: string) => setDone((d) => { const n = new Set(d); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  const word = () => {
    const blocks: DocBlock[] = [
      { kind: 'title', text: title },
      { kind: 'para', text: [summary, `Prepared ${new Date().toLocaleDateString()}`].filter(Boolean).join('  ·  '), color: '#6B7280' },
    ];
    for (const sec of ORDER) {
      const rows = numbered.filter((x) => x.s.section === sec);
      if (!rows.length) continue;
      blocks.push({ kind: 'h2', text: SECTION_TITLES[sec] }, { kind: 'table', header: ['✓', '#', 'Step', 'Where', 'Details'], widths: [0.05, 0.05, 0.45, 0.17, 0.28], rows: rows.map(({ s, n }) => ['☐', String(n), s.text, s.where, s.detail]) });
    }
    if (back.length) {
      blocks.push({ kind: 'h2', text: 'If it has to be undone (rollback, in this order)' }, { kind: 'table', header: ['#', 'Step', 'Where'], widths: [0.06, 0.64, 0.3], rows: back.map((s, i) => [String(i + 1), s.undo, s.where]) });
    }
    blocks.push({ kind: 'h2', text: 'Sign-off' }, { kind: 'table', header: ['', 'Name', 'Date / time', 'Signature'], widths: [0.25, 0.25, 0.2, 0.3], rows: [['Technician', '', '', ''], ['Client', '', '', '']] });
    downloadBlob(`${safeName(project.name)} - cutover plan.docx`, new Blob([writeDocx({ title, landscape: false, media: {}, blocks }) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
  };
  const csv = () => {
    const rows = [['#', 'Section', 'Step', 'Where', 'Details', 'To undo']];
    for (const { s, n } of numbered) rows.push([String(n), SECTION_TITLES[s.section], s.text, s.where, s.detail, s.undo]);
    downloadBlob(`${safeName(project.name)} - cutover plan.csv`, new Blob(['\ufeff' + csvOf(rows)], { type: 'text/csv' }));
  };

  const row = ({ s, n }: { s: CutoverStep; n: number }) => (
    <tr key={n} className={`border-b border-gray-100 align-top ${done.has(tick(s)) ? 'text-gray-400 line-through' : ''}`}>
      <td className="py-1 pr-2"><input type="checkbox" checked={done.has(tick(s))} onChange={() => toggle(tick(s))} aria-label={`Done: ${s.text}`} /></td>
      <td className="py-1 pr-2 text-gray-500">{n}</td>
      <td className="py-1 pr-2">{s.text}</td>
      <td className="py-1 pr-2 text-gray-600">{s.where}</td>
      <td className="py-1 text-gray-500">{s.detail}</td>
    </tr>
  );

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) { (document.activeElement as HTMLElement | null)?.blur(); onClose(); } }}>
      <div className="flex h-[680px] max-h-full w-[960px] max-w-full flex-col rounded-lg bg-white shadow-2xl" role="dialog" aria-modal="true" aria-label="Cutover plan">
        <header className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5">
          <div>
            <h2 className="font-semibold text-gray-900">{title}</h2>
            <p className="text-xs text-gray-500">{work ? summary : 'From Current vs Proposed: equipment marked Planned or Retired, cables marked New or Remove.'}</p>
          </div>
          <button className="text-xl leading-none text-gray-400 hover:text-gray-700" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-3 text-sm">
          {!work ? (
            <div className="mx-auto max-w-lg py-8 text-center text-gray-600">
              <p className="mb-2 font-medium text-gray-800">Nothing is planned yet.</p>
              <p className="text-xs">Mark the new equipment <b>Planned</b> and the equipment going <b>Retired</b> (Status in Shape Data), and cables <b>New</b> or <b>Remove</b> (Change, in the cable&apos;s Shape Data). A cable that moves is drawn twice: the old one marked Remove and the new one marked New, both on the same port. Review → Scenario → Changes shows them.</p>
            </div>
          ) : (
            <>
              {ORDER.map((sec) => {
                const rows = numbered.filter((x) => x.s.section === sec);
                return rows.length > 0 && (
                  <section key={sec} className="mb-3">
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">{SECTION_TITLES[sec]}</h3>
                    <table className="w-full text-xs"><tbody>{rows.map(row)}</tbody></table>
                  </section>
                );
              })}
              {back.length > 0 && (
                <details className="mt-2 rounded border border-amber-200 bg-amber-50 p-2">
                  <summary className="cursor-pointer text-xs font-semibold text-amber-900">If it has to be undone: {back.length} step{back.length === 1 ? '' : 's'}, last first</summary>
                  <ol className="ml-5 mt-1 list-decimal text-xs text-amber-900">{back.map((s, i) => <li key={i}>{s.undo}{s.where ? <span className="text-amber-700"> · {s.where}</span> : null}</li>)}</ol>
                </details>
              )}
            </>
          )}
        </div>
        <footer className="flex items-center justify-between border-t border-gray-200 px-4 py-2.5">
          <span className="text-xs text-gray-500">{work ? `${plan.steps.filter((s) => done.has(tick(s))).length} of ${plan.steps.length} ticked (not saved: tick them on the printed copy)` : ''}</span>
          <div className="flex gap-2">
            <button className="rounded px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100 disabled:opacity-50" disabled={!work} onClick={csv}>CSV</button>
            <button className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50" disabled={!work} onClick={word}>Word (.docx)</button>
            <button className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700" onClick={onClose}>Close</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
