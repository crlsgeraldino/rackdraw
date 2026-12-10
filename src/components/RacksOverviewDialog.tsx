'use client';

import { useEscape } from '@/lib/useEscape';
import { useDialogFocus } from '@/lib/useDialogFocus';
import { useMemo, useState } from 'react';
import { rackOverview, type Level, type RackOverviewRow } from '@/lib/rackOverview';
import { fmtRuntime } from '@/lib/rackPower';
import { findStencil, useCurrentProject, useDiagram } from '@/store/useDiagramStore';

const TONE: Record<Level, string> = { ok: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-red-600' };
const levelOf = (x: number | undefined): Level => (x === undefined ? 'ok' : x > 1 ? 'bad' : x > 0.8 ? 'warn' : 'ok');

/** A bar from 0 to 100 % (over 100 % fills red), with its text under it. */
function Bar({ value, label, level, title }: { value?: number; label: string; level: Level; title?: string }) {
  if (value === undefined) return <span className="text-xs text-gray-400" title={title}>{label}</span>;
  return (
    <div className="min-w-24" title={title}>
      <div className="h-2 overflow-hidden rounded-full bg-gray-200" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={title ?? label}>
        <div className={`h-full rounded-full ${TONE[level]}`} style={{ width: `${Math.min(100, Math.round(value * 100))}%` }} />
      </div>
      <div className="mt-0.5 text-[11px] text-gray-600">{label}</div>
    </div>
  );
}

type Sort = 'name' | 'space' | 'power' | 'check';

/** Data → Racks Overview: every rack, how full and how loaded, what needs attention; click one to open it. */
export function RacksOverviewDialog({ onClose }: { onClose: () => void }) {
  const project = useCurrentProject();
  const custom = useDiagram((s) => s.customStencils);
  const rows = useMemo(() => rackOverview(project, (id) => findStencil(id, custom)), [project, custom]);
  const [sort, setSort] = useState<Sort>('check');
  useEscape(onClose);
  const dialogBox = useDialogFocus<HTMLDivElement>();

  const rank: Record<Level, number> = { bad: 0, warn: 1, ok: 2 };
  const sorted = [...rows].sort((a, b) =>
    sort === 'space' ? b.space - a.space
      : sort === 'power' ? b.powerW - a.powerW
        : sort === 'check' ? rank[a.level] - rank[b.level] || b.space - a.space
          : a.name.localeCompare(b.name, undefined, { numeric: true }));
  const total = rows.reduce((t, r) => ({ units: t.units + r.units, used: t.used + r.usedU, w: t.w + r.powerW, btu: t.btu + r.btu, lb: t.lb + r.weightLb, ports: t.ports + r.freePorts }), { units: 0, used: 0, w: 0, btu: 0, lb: 0, ports: 0 });
  const attention = rows.filter((r) => r.level !== 'ok').length;

  const open = (r: RackOverviewRow) => {
    const s = useDiagram.getState();
    s.selectRack(r.id);
    s.setView('racks');
    onClose();
  };
  const th = (key: Sort | null, text: string, cls = '') => (
    <th className={`px-2 py-1.5 font-medium ${cls}`} aria-sort={key && sort === key ? 'descending' : undefined}>
      {key ? <button type="button" className={`hover:text-blue-700 ${sort === key ? 'text-gray-900' : ''}`} onClick={() => setSort(key)}>{text}{sort === key ? ' ▾' : ''}</button> : text}
    </th>
  );

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30" onMouseDown={(e) => { if (e.target === e.currentTarget) { (document.activeElement as HTMLElement | null)?.blur(); onClose(); } }}>
      <div ref={dialogBox} role="dialog" aria-modal="true" aria-label="Racks overview" className="flex max-h-[88vh] w-[min(1100px,96vw)] flex-col rounded-lg bg-white shadow-xl">
        <div className="flex items-center gap-3 border-b border-gray-200 px-4 py-3">
          <h2 className="text-base font-semibold text-gray-900">Racks overview</h2>
          {rows.length > 0 && (
            <span className={`rounded-full px-2 py-0.5 text-xs ${attention ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'}`}>
              {attention ? `${attention} of ${rows.length} rack${rows.length === 1 ? '' : 's'} need attention` : `All ${rows.length} rack${rows.length === 1 ? '' : 's'} OK`}
            </span>
          )}
          <button className="ml-auto rounded px-2 text-lg text-gray-500 hover:bg-gray-100" onClick={onClose} aria-label="Close">×</button>
        </div>
        {rows.length === 0 ? (
          <p className="p-6 text-sm text-gray-600">This client has no racks yet. Add one in the Racks view (View → Racks), or build one from the diagram with Data → Rack from Diagram.</p>
        ) : (
          <div className="min-h-0 overflow-auto px-4 pb-3">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-gray-300 text-left text-xs text-gray-500">
                  {th('name', 'Rack')}{th('space', 'Space', 'w-40')}{th('power', 'Power', 'w-36')}<th className="w-36 px-2 py-1.5 font-medium">Circuit</th><th className="w-40 px-2 py-1.5 font-medium">UPS</th>
                  <th className="px-2 py-1.5 text-right font-medium" title="Switch ports (RJ45 / SFP) with nothing plugged in">Free ports</th>{th('check', 'Check')}
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.id} className="border-b border-gray-100 align-top hover:bg-gray-50">
                    <td className="px-2 py-2">
                      <button type="button" className="text-left font-medium text-blue-700 hover:underline" onClick={() => open(r)} title="Open this rack">{r.name}</button>
                      <div className="text-[11px] text-gray-500">{[r.location, `${r.devices} device${r.devices === 1 ? '' : 's'}`, r.photos ? `${r.photos} photo${r.photos === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="px-2 py-2"><Bar value={r.space} level={r.usedU >= r.units ? 'bad' : r.space >= 0.9 ? 'warn' : 'ok'} label={`${r.usedU} of ${r.units}U · ${r.largestFreeU}U free together`} title={`Space used in ${r.name}`} /></td>
                    <td className="px-2 py-2 text-xs text-gray-700">
                      <div className="font-medium text-gray-900">{r.powerW ? `${r.powerW} W` : '–'}</div>
                      <div className="text-[11px] text-gray-500">{[r.btu && `${r.btu} BTU/h`, r.weightLb && `${r.weightLb} lb`].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="px-2 py-2"><Bar value={r.circuit} level={levelOf(r.circuit)} label={r.circuitText ? r.circuitText.replace(/: (\d+%)$/, ' · $1') : 'No circuit entered'} title={`Circuit load in ${r.name}`} /></td>
                    <td className="px-2 py-2"><Bar value={r.ups} level={levelOf(r.ups)} label={r.ups === undefined ? 'No UPS' : `${Math.round(r.ups * 100)}% · ~${fmtRuntime(r.runtimeMin ?? Infinity)}`} title={r.upsText || `UPS load in ${r.name}`} /></td>
                    <td className="px-2 py-2 text-right tabular-nums text-gray-800">{r.freePorts}</td>
                    <td className="px-2 py-2 text-xs">
                      {r.checks.length ? (
                        <ul className="space-y-0.5">
                          {r.checks.map((c) => <li key={c.text} className={c.level === 'bad' ? 'font-medium text-red-700' : 'text-amber-800'}>{c.level === 'bad' ? '✕' : '!'} {c.text}</li>)}
                        </ul>
                      ) : <span className="text-emerald-700">✓ OK</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
              {rows.length > 1 && (
                <tfoot>
                  <tr className="border-t border-gray-300 text-xs font-medium text-gray-700">
                    <td className="px-2 py-2">All {rows.length} racks</td>
                    <td className="px-2 py-2">{total.used} of {total.units}U</td>
                    <td className="px-2 py-2">{total.w} W · {total.btu} BTU/h · {total.lb} lb</td>
                    <td /><td />
                    <td className="px-2 py-2 text-right tabular-nums">{total.ports}</td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
            <p className="mt-2 text-[11px] text-gray-500">Power, heat and weight use each device’s own figures, else typical ones. Circuits and UPSes are flagged above 80%, the usual limit for a continuous load.</p>
          </div>
        )}
      </div>
    </div>
  );
}
