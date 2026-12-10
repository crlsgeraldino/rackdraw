'use client';

/*
 * Data → Excel Data → Import cable schedule: match the sheet's columns (from device / port, to device / port,
 * cable type, label, length, VLAN), see which rows become cables and why others don't, then add them in one step.
 */
import { useMemo, useState } from 'react';
import { notify } from '@/components/MessageHost';
import { autoMapCables, CABLE_FIELDS, planCableImport, type CableField, type CableMapping } from '@/lib/cableImport';
import type { Table } from '@/lib/dataImport';
import { activePage } from '@/lib/project';
import { STENCILS } from '@/lib/stencils';
import { useEscape } from '@/lib/useEscape';
import { useDialogFocus } from '@/lib/useDialogFocus';
import { getStencil, useCurrentProject, useDiagram } from '@/store/useDiagramStore';

let seq = 0;
const tempId = () => `n-imp-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export function CableImportDialog({ fileName, table, onClose, title = 'Import cable schedule', note, fromSwitch }: {
  fileName: string; table: Table; onClose: () => void;
  title?: string;
  /** A line under the summary (e.g. which switch ports were left out). */
  note?: string;
  /** Cables read from a switch's output: its columns are known (no column picker), and new devices are added. */
  fromSwitch?: boolean;
}) {
  useEscape(onClose);
  const box = useDialogFocus<HTMLDivElement>();
  const project = useCurrentProject();
  const custom = useDiagram((s) => s.customStencils);
  const [mapping, setMapping] = useState<CableMapping>(() => autoMapCables(table.headers));
  const [createMissing, setCreateMissing] = useState(!!fromSwitch);
  const [stencilId, setStencilId] = useState('workstation');
  const stencils = [...Object.values(custom), ...STENCILS];
  const ready = mapping.fromDevice >= 0 && mapping.toDevice >= 0;
  const plan = useMemo(
    () => (ready ? planCableImport(project, table, mapping, getStencil, { createMissing, newStencilId: stencilId, activePageId: activePage(project).id, newId: tempId }) : null),
    [ready, project, table, mapping, createMissing, stencilId],
  );
  const setCol = (k: CableField, i: number) => setMapping((m) => ({ ...m, [k]: i }));
  const pageName = (id: string) => project.pages.find((p) => p.id === id)?.name ?? '';

  const apply = () => {
    if (!plan) return;
    useDiagram.getState().applyCableImport(plan);
    // Which page(s) they went on: the import may land on a page other than the one open.
    const pages = [...new Set(plan.cables.map((c) => pageName(c.pageId)).filter(Boolean))];
    const on = pages.length ? ` on ${pages.length === 1 ? `the page "${pages[0]}"` : `the pages ${pages.map((x) => `"${x}"`).join(', ')}`}` : '';
    notify(`Added ${plan.cables.length} cable${plan.cables.length === 1 ? '' : 's'}${plan.devices.length ? ` and ${plan.devices.length} device${plan.devices.length === 1 ? '' : 's'}` : ''}${on}.${plan.skipped.length ? `\n${plan.skipped.length} row${plan.skipped.length === 1 ? '' : 's'} skipped.` : ''}\n\nUndo takes the whole import back.`);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/40 p-4" onMouseDown={onClose}>
      <div ref={box} className="flex h-[620px] max-h-full w-[1000px] max-w-full flex-col rounded-lg bg-white shadow-2xl" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5">
          <div>
            <h2 className="font-semibold text-gray-900">{title}</h2>
            <p className="text-xs text-gray-500">{fileName} · {table.rows.length} row{table.rows.length === 1 ? '' : 's'} · devices are found by name, ports by their label (&quot;Gi1/0/14&quot;, &quot;14&quot;, &quot;P14&quot;)</p>
          </div>
          <button className="text-xl leading-none text-gray-400 hover:text-gray-700" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="flex min-h-0 flex-1">
          <div className="w-72 shrink-0 overflow-y-auto border-r border-gray-200 p-3 text-sm">
            {!fromSwitch && <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Columns</h3>}
            {!fromSwitch && CABLE_FIELDS.map((f) => (
              <label key={f.key} className="mb-1.5 flex items-center gap-2">
                <span className="w-24 shrink-0 text-xs text-gray-700">{f.label}{f.required && <span className="text-red-600"> *</span>}</span>
                <select className="min-w-0 flex-1 rounded border border-gray-300 px-1 py-0.5 text-xs" value={mapping[f.key]} onChange={(e) => setCol(f.key, Number(e.target.value))} aria-label={f.label}>
                  <option value={-1}>(none)</option>
                  {table.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                </select>
              </label>
            ))}
            <h3 className={`mb-2 ${fromSwitch ? '' : 'mt-4'} text-xs font-semibold uppercase tracking-wide text-gray-500`}>Devices not on the drawing</h3>
            <label className="mb-2 flex items-start gap-2 text-xs text-gray-700">
              <input type="checkbox" className="mt-0.5" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} />
              <span>Add them (on the page of the device they connect to). The shape is guessed from {fromSwitch ? 'what the switch reports (phone, access point, switch, router) and the name' : <>the name (&quot;switch&quot;, &quot;AP&quot;, &quot;printer&quot;…)</>}, else:</span>
            </label>
            <select className="w-full rounded border border-gray-300 px-1 py-0.5 text-xs" disabled={!createMissing} value={stencilId} onChange={(e) => setStencilId(e.target.value)} aria-label="Shape for new devices">
              {stencils.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="min-w-0 flex-1 overflow-auto p-3 text-sm">
            {!plan ? <p className="text-gray-500">Choose the columns that hold the From device and the To device.</p> : (
              <>
                <p className="mb-2 text-gray-700">
                  <b>{plan.cables.length}</b> cable{plan.cables.length === 1 ? '' : 's'} to add
                  {plan.devices.length > 0 && <>, <b>{plan.devices.length}</b> new device{plan.devices.length === 1 ? '' : 's'}</>}
                  {plan.skipped.length > 0 && <>, <b className="text-amber-700">{plan.skipped.length}</b> row{plan.skipped.length === 1 ? '' : 's'} skipped</>}.
                </p>
                {note && <p className="mb-2 text-xs text-gray-500">{note}</p>}
                {plan.skipped.length > 0 && (
                  <table className="mb-3 w-full text-xs">
                    <thead><tr className="border-b border-gray-200 text-left text-gray-500"><th className="w-14 py-0.5 font-medium">Row</th><th className="font-medium">Skipped because</th></tr></thead>
                    <tbody>{plan.skipped.map((s) => <tr key={s.row} className="border-b border-gray-100 text-amber-800"><td className="py-0.5">{s.row}</td><td>{s.reason}</td></tr>)}</tbody>
                  </table>
                )}
                <table className="w-full text-xs">
                  <thead><tr className="border-b border-gray-200 text-left text-gray-500">{['Row', 'Cable', 'Type', 'Label', 'Length', 'Page'].map((h) => <th key={h} className="py-0.5 pr-2 font-medium">{h}</th>)}</tr></thead>
                  <tbody>
                    {plan.cables.map((c) => (
                      <tr key={c.row} className="border-b border-gray-100">
                        <td className="py-0.5 pr-2 text-gray-500">{c.row}</td>
                        <td className="pr-2">{c.text}</td>
                        <td className="pr-2">{c.data.cable}</td>
                        <td className="pr-2">{c.data.label}</td>
                        <td className="pr-2">{c.data.length}</td>
                        <td className="pr-2 text-gray-500">{pageName(c.pageId)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        </div>
        <footer className="flex justify-end gap-2 border-t border-gray-200 px-4 py-2.5">
          <button className="rounded px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100" onClick={onClose}>Cancel</button>
          <button className="rounded bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50" disabled={!plan || !plan.cables.length} onClick={apply}>
            Add {plan?.cables.length ?? 0} cable{plan?.cables.length === 1 ? '' : 's'}
          </button>
        </footer>
      </div>
    </div>
  );
}
