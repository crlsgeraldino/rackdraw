'use client';

/*
 * Review → Failure Impact (lib/impact.ts): on the drawing, what goes down when one device or rack PDU fails (red), what
 * keeps running on its backup (amber), the rest faded; and a list of the client's single points of failure.
 */
import { Panel } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { csvOf } from '@/lib/csv';
import { downloadBlob, safeName } from '@/lib/export';
import { failureImpact, refKey, singlePoints, type FailRef, type Hit } from '@/lib/impact';
import { escapeBusy, useEscape } from '@/lib/useEscape';
import { useDialogFocus } from '@/lib/useDialogFocus';
import { useFocus } from './FocusLayer';
import { getStencil, useCurrentPage, useCurrentProject, useDiagram } from '@/store/useDiagramStore';

/** The failure shown on the drawing; null = none. Not saved. */
export const useImpact = create<{ ref: FailRef | null }>(() => ({ ref: null }));
export const showImpact = (ref: FailRef | null) => useImpact.setState({ ref });

const q = (s: string) => JSON.stringify(s);

function impactCss(failed: string | undefined, down: Hit[], backup: Hit[]): string {
  const sel = (id: string) => `body:not(.nc-exporting) .react-flow .react-flow__node[data-id=${q(id)}]`;
  const keep = [...(failed ? [failed] : []), ...down.map((h) => h.id), ...backup.map((h) => h.id)].map(sel);
  return [
    'body:not(.nc-exporting) .react-flow .react-flow__node:not(.react-flow__node-zone):not(.react-flow__node-backdrop), body:not(.nc-exporting) .react-flow .react-flow__edge { opacity: 0.18; transition: opacity 0.15s; }',
    keep.length ? `${keep.join(',\n')} { opacity: 1; }` : '',
    failed ? `${sel(failed)} { outline: 3px dashed #111827; outline-offset: 6px; border-radius: 6px; }` : '',
    down.length ? `${down.map((h) => sel(h.id)).join(',\n')} { outline: 3px solid #dc2626; outline-offset: 5px; border-radius: 6px; }` : '',
    backup.length ? `${backup.map((h) => sel(h.id)).join(',\n')} { outline: 3px solid #f59e0b; outline-offset: 5px; border-radius: 6px; }` : '',
  ].join('\n');
}

/** The highlight and the bar naming the failure, inside the canvas. */
export function ImpactLayer() {
  const ref = useImpact((s) => s.ref);
  const project = useCurrentProject();
  const page = useCurrentPage();
  const [open, setOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  // Under the VLAN Focus bar when both are on.
  const focusOn = useFocus((s) => !!s.key);
  // The Details list closes on a click anywhere else (it would cover the devices under it).
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!barRef.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);
  const scenario = project.display?.scenario;
  const impact = useMemo(() => (ref ? failureImpact(project, ref, getStencil, scenario) : null), [ref, project, scenario]);

  // Another client, or the rack view (where nothing shows it): the failure is put away.
  useEffect(() => useDiagram.subscribe((s, prev) => { if (s.currentId !== prev.currentId || (s.view !== prev.view && s.view !== 'diagram')) showImpact(null); }), []);
  // The device, rack or PDU was deleted: nothing to show.
  useEffect(() => {
    if (!ref) return;
    const there = 'nodeId' in ref
      ? project.pages.some((pg) => pg.nodes.some((n) => n.id === ref.nodeId))
      : (project.racks ?? []).some((r) => r.id === ref.rackId && r.items.some((it) => it.id === ref.itemId));
    if (!there) showImpact(null);
  }, [ref, project]);
  useEffect(() => {
    if (!ref) return;
    const esc = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      // A dialog or side panel (Comments, Check Diagram) closes first.
      if (e.key !== 'Escape' || e.defaultPrevented || escapeBusy() || document.querySelector('[aria-modal="true"], [role=alertdialog]')) return;
      // First Escape clears this; the VLAN Focus bar (if on too) waits for the next one.
      if (!t?.closest('input, textarea, select')) { e.preventDefault(); showImpact(null); }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [ref]);

  if (!ref || !impact) return null;
  const here = (h: Hit) => h.pageId === page.id;
  const elsewhere = impact.down.filter((h) => !here(h)).length;
  const power = impact.down.filter((h) => h.why === 'power').length;
  const goTo = (h: Hit) => { if (!here(h)) useDiagram.getState().setActivePage(h.pageId); };
  const pageName = (id: string) => project.pages.find((p) => p.id === id)?.name ?? '';
  return (
    <>
      <style>{impactCss('nodeId' in ref ? ref.nodeId : undefined, impact.down.filter(here), impact.backup.filter(here))}</style>
      <Panel position="top-center" style={focusOn ? { marginTop: 52 } : undefined}>
        <div ref={barRef} role="status" aria-label="Failure impact" className="relative flex items-center gap-2 whitespace-nowrap rounded-full border border-red-300 bg-red-50 py-1 pl-3 pr-1.5 text-xs text-red-900 shadow-sm">
          <span>
            {impact.hidden ? <><b>{impact.name}</b> is {impact.hidden === 'offline' ? 'offline' : impact.hidden === 'planned' ? 'planned, not in the current network' : 'retired, not in the network after the changes'}: its failure changes nothing here (Review → Scenario)</> : <>
            If <b>{impact.name}</b> fails:{' '}
            {impact.down.length ? <><b>{impact.down.length}</b> device{impact.down.length === 1 ? '' : 's'} go{impact.down.length === 1 ? 'es' : ''} down</> : 'nothing else goes down'}
            {power > 0 && <> ({power} lose power)</>}
            {impact.backup.length > 0 && <> · <span className="text-amber-700"><b>{impact.backup.length}</b> on {impact.backup.length === 1 ? 'its' : 'their'} backup</span></>}
            {elsewhere > 0 && <> · {elsewhere} on other pages</>}
            </>}
          </span>
          {(impact.down.length > 0 || impact.backup.length > 0) && (
            <button type="button" className="rounded-full px-2 py-0.5 font-medium text-red-800 hover:bg-red-100" onClick={() => setOpen((o) => !o)} aria-expanded={open}>Details {open ? '▴' : '▾'}</button>
          )}
          <button type="button" className="rounded-full px-2 py-0.5 font-medium text-red-800 hover:bg-red-100" onClick={() => showImpact(null)} title="Show everything again (Esc)">Clear</button>
          {open && (
            <div className="absolute left-1/2 top-full z-50 mt-1 max-h-80 w-[440px] -translate-x-1/2 overflow-y-auto whitespace-normal rounded-lg border border-gray-200 bg-white p-2 text-left text-xs text-gray-800 shadow-xl">
              {[['Goes down', impact.down, 'text-red-700'], ['Keeps running on its backup', impact.backup, 'text-amber-700']].map(([title, list, color]) => (list as Hit[]).length > 0 && (
                <div key={title as string} className="mb-2">
                  <h4 className={`mb-1 font-semibold ${color as string}`}>{title as string}</h4>
                  <ul>
                    {(list as Hit[]).map((h) => (
                      <li key={h.id}>
                        <button type="button" className="w-full rounded px-1 py-0.5 text-left hover:bg-gray-100" onClick={() => goTo(h)} title={here(h) ? '' : `On page ${pageName(h.pageId)}: click to go there`}>
                          <b>{h.name}</b> <span className="text-gray-500">{h.detail}{here(h) ? '' : ` · ${pageName(h.pageId)}`}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <p className="text-[11px] text-gray-500">The way out is {impact.outName}. Worked out from the cables and the rack power cords; supplies that aren&apos;t plugged in and devices never connected aren&apos;t counted.</p>
            </div>
          )}
        </div>
      </Panel>
    </>
  );
}

/** Review → Failure Impact: the single points of failure, worst first. */
export function FailureImpactDialog({ onClose }: { onClose: () => void }) {
  useEscape(onClose);
  const box = useDialogFocus<HTMLDivElement>();
  const project = useCurrentProject();
  const scenario = project.display?.scenario;
  const list = useMemo(() => singlePoints(project, getStencil, scenario), [project, scenario]);
  const pageName = (id?: string) => project.pages.find((p) => p.id === id)?.name ?? '';
  const show = (ref: FailRef, pageId?: string) => {
    const s = useDiagram.getState();
    // A rack PDU: stay on this page if something on it goes down, else the first page where something does.
    const downIds = new Set(list.find((x) => refKey(x.ref) === refKey(ref))?.impact.down.map((h) => h.id) ?? []);
    const hits = (pgId: string) => project.pages.find((pg) => pg.id === pgId)?.nodes.some((n) => downIds.has(n.id));
    const target = pageId ?? (hits(project.activePageId) ? project.activePageId : project.pages.find((pg) => hits(pg.id))?.id);
    if (target && target !== project.activePageId) s.setActivePage(target);
    // The highlight is drawn on the diagram, not in the rack view.
    if (s.view !== 'diagram') s.setView('diagram');
    showImpact(ref);
    onClose();
  };
  const exportCsv = () => {
    const rows = [['Fails', 'Page', 'Goes down', 'Of which lose power', 'On backup', 'What goes down']];
    for (const x of list) rows.push([x.name, pageName(x.pageId) || 'Rack power', String(x.impact.down.length), String(x.impact.down.filter((h) => h.why === 'power').length), String(x.impact.backup.length), x.impact.down.map((h) => h.name).join(', ')]);
    downloadBlob(`${safeName(project.name)} - single points of failure.csv`, new Blob(['\ufeff' + csvOf(rows)], { type: 'text/csv' }));
  };
  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) { (document.activeElement as HTMLElement | null)?.blur(); onClose(); } }}>
      <div ref={box} className="flex max-h-full w-[820px] max-w-full flex-col rounded-lg bg-white shadow-2xl" role="dialog" aria-modal="true" aria-label="Failure impact">
        <header className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5">
          <div>
            <h2 className="font-semibold text-gray-900">Failure impact: single points of failure</h2>
            <p className="text-xs text-gray-500">Equipment whose failure takes other devices down (by cables and rack power cords){scenario === 'current' ? ', in the current network' : scenario === 'proposed' ? ', after the planned changes' : ', in today\'s network (planned equipment left out; retired equipment still runs until the job is done, but isn\'t listed)'}. Click one to see it on the drawing.</p>
          </div>
          <button className="text-xl leading-none text-gray-400 hover:text-gray-700" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-3 text-sm">
          {!list.length ? (
            <p className="py-6 text-center text-gray-500">No single points of failure found: no device or PDU takes another down on its own. (Cables and rack power cords are what count; draw them first.)</p>
          ) : (
            <table className="w-full text-xs">
              <thead><tr className="border-b border-gray-200 text-left text-gray-500">{['If this fails', 'Where', 'Goes down', 'On backup', ''].map((h) => <th key={h} className="py-1 pr-2 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {list.map((x) => {
                  const power = x.impact.down.filter((h) => h.why === 'power').length;
                  return (
                    <tr key={refKey(x.ref)} className="border-b border-gray-100 align-top">
                      <td className="py-1 pr-2 font-medium text-gray-900">{x.name}</td>
                      <td className="py-1 pr-2 text-gray-500">{pageName(x.pageId) || 'Rack power'}</td>
                      <td className="py-1 pr-2">
                        <b className="text-red-700">{x.impact.down.length}</b>{power > 0 && <span className="text-gray-500"> ({power} power)</span>}
                        <span className="block max-w-[340px] truncate text-gray-500" title={x.impact.down.map((h) => h.name).join(', ')}>{x.impact.down.map((h) => h.name).join(', ')}</span>
                      </td>
                      <td className="py-1 pr-2 text-amber-700">{x.impact.backup.length || ''}</td>
                      <td className="py-1 text-right"><button className="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-50" onClick={() => show(x.ref, x.pageId)}>Show</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <footer className="flex items-center justify-between border-t border-gray-200 px-4 py-2.5">
          <span className="text-xs text-gray-500">Tip: select a device and use Shape → What If It Fails, or right-click it.</span>
          <div className="flex gap-2">
            <button className="rounded px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100 disabled:opacity-50" disabled={!list.length} onClick={exportCsv}>Export CSV</button>
            <button className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700" onClick={onClose}>Close</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
