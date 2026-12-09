'use client';

import { ask } from '@/components/MessageHost';
import { useMemo, useState } from 'react';
import { pageLegend, type LegendItem } from '@/lib/pageLegend';
import { DEFAULT_DISPLAY } from '@/lib/display';
import { setPref, usePref } from '@/lib/prefs';
import type { CableColorBy, DeviceColorBy } from '@/lib/types';
import { getStencil, useCurrentPage, useCurrentProject, useDiagram } from '@/store/useDiagramStore';
import { Big } from './ribbon/parts';

const DEVICE_OPTIONS: { value: DeviceColorBy; label: string }[] = [
  { value: 'none', label: 'No color' },
  { value: 'status', label: 'Status (active / planned…)' },
  { value: 'location', label: 'Location' },
  { value: 'model', label: 'Model' },
  { value: 'layer', label: 'Layer' },
  { value: 'warranty', label: 'Warranty (expired / expiring / covered)' },
];
const CABLE_OPTIONS: { value: CableColorBy; label: string }[] = [
  { value: 'type', label: 'Cable type' },
  { value: 'vlan', label: 'VLAN' },
];

/** A legend item's sample: a short line in the cable's style, a colour square, or a dashed outline. */
export function LegendSwatch({ i }: { i: LegendItem }) {
  if (i.kind === 'line') {
    return (
      <svg width="24" height="10" className="shrink-0" aria-hidden>
        <line x1="1" y1="5" x2="23" y2="5" stroke={i.color} strokeWidth={Math.max(1.5, i.width ?? 2)} strokeDasharray={i.dash} strokeLinecap={i.dash ? 'butt' : 'round'} />
      </svg>
    );
  }
  if (i.kind === 'ring') {
    return (
      <svg width="24" height="12" className="shrink-0" aria-hidden>
        <line x1="1" y1="4" x2="23" y2="4" stroke="#2563eb" strokeWidth="1.5" /><line x1="1" y1="8" x2="23" y2="8" stroke="#2563eb" strokeWidth="1.5" />
        <ellipse cx="12" cy="6" rx="3" ry="5.5" fill="none" stroke={i.color} strokeWidth="1.4" />
      </svg>
    );
  }
  if (i.kind === 'group') return <span className="inline-block h-3 w-5 shrink-0 rounded-full" style={{ border: `1.5px dashed ${i.color}` }} />;
  return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: i.kind === 'outline' ? 'transparent' : i.color, border: `2px ${i.kind === 'outline' ? 'dashed' : 'solid'} ${i.color}` }} />;
}

/** On-canvas legend for this page: the line styles and colours actually used on it (see lib/pageLegend.ts). */
export function Legend() {
  const project = useCurrentProject();
  const page = useCurrentPage();
  const s = project.display ?? DEFAULT_DISPLAY;
  const groups = useMemo(() => (s.showLegend ? pageLegend(project, page, getStencil) : []), [s.showLegend, project, page]);
  const [open, setOpen] = useState(true);
  if (!groups.length) return null;
  // The drawing underneath stays usable: clicks and drags go through the legend (only its header takes them, to fold
  // it away), as it sits over a corner of the canvas.
  return (
    <div className="nc-legend pointer-events-none max-w-60 rounded border border-gray-300 bg-white/95 p-2 text-[11px] shadow-sm">
      <button className={`pointer-events-auto flex w-full items-center justify-between text-[11px] font-bold uppercase tracking-wide text-gray-700 ${open ? 'mb-1 border-b border-gray-200 pb-0.5' : ''}`}
        onClick={() => setOpen((o) => !o)} title={open ? 'Fold the legend away (it stays on PDFs and Visio drawings)' : 'Show the legend'} aria-expanded={open}>
        Legend <span className="ml-3 text-gray-400">{open ? '▾' : '▸'}</span>
      </button>
      {open && groups.map((g) => (
        <div key={g.title} className="mb-1 last:mb-0">
          <div className="mb-0.5 font-semibold uppercase tracking-wide text-gray-500">{g.title}</div>
          {g.items.map((i) => (
            <div key={i.label} className="flex items-center gap-1.5">
              <LegendSwatch i={i} />
              <span className="truncate">{i.label}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Toolbar "View" menu: data colors, legend and layers. */
export function ViewMenu({ label = 'View' }: { label?: string } = {}) {
  const project = useCurrentProject();
  const page = useCurrentPage();
  const { mapAllDevices, setDisplay, addLayer, renameLayer, deleteLayer, toggleLayer, assignSelectionToLayer, updateLayer, setActiveLayer } = useDiagram.getState();
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const quickInfo = usePref('quickInfo');
  const s = project.display ?? DEFAULT_DISPLAY;
  const layers = project.layers ?? [];
  const selected = page.nodes.filter((n) => n.selected && (n.type === 'device' || n.type === 'shape')).length + page.edges.filter((e) => e.selected).length;
  const count = (id: string) =>
    project.pages.reduce((n, pg) => n + pg.nodes.filter((x) => (x.type === 'device' || x.type === 'shape') && x.data.layer === id).length + pg.edges.filter((e) => e.data?.layer === id).length, 0);
  const hiddenCount = layers.filter((l) => !l.visible).length;

  return (
    <div className="relative">
      <Big icon="layers" label={`${label}${hiddenCount ? ` (${hiddenCount} hidden)` : ''}`} caret active={open} onClick={() => setOpen((o) => !o)} title="Layers: show, hide, lock and colour groups of items" />
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-[27rem] rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-xl ring-1 ring-black/5">
          <div className="mb-3 grid grid-cols-2 gap-2">
            <label className="block text-xs text-gray-600">
              Color devices by
              <select className="mt-0.5 w-full rounded border border-gray-300 px-1 py-1 text-sm" value={s.deviceColor} onChange={(e) => setDisplay({ deviceColor: e.target.value as DeviceColorBy })}>
                {DEVICE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <label className="block text-xs text-gray-600">
              Color cables by
              <select className="mt-0.5 w-full rounded border border-gray-300 px-1 py-1 text-sm" value={s.cableColor} onChange={(e) => setDisplay({ cableColor: e.target.value as CableColorBy })}>
                {CABLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          </div>
          <label className="mb-3 flex items-center gap-1.5 text-xs text-gray-600">
            <input type="checkbox" checked={s.showLegend} onChange={(e) => setDisplay({ showLegend: e.target.checked })} /> Show legend
          </label>
          <label className="-mt-2 mb-3 flex items-center gap-1.5 text-xs text-gray-600" title="Where two cables cross, the horizontal one hops over the other (also in prints and exports)">
            <input type="checkbox" checked={s.lineJumps !== false} onChange={(e) => setDisplay({ lineJumps: e.target.checked })} /> Line jumps where cables cross
          </label>
          <label className="-mt-2 mb-3 flex items-center gap-1.5 text-xs text-gray-600" title="Hover a device to see its details (IP, serial, rack, ports…) in a floating card">
            <input type="checkbox" checked={quickInfo} onChange={(e) => setPref('quickInfo', e.target.checked)} /> Quick info on hover
          </label>
          <div className="-mt-1 mb-3 flex items-center gap-2 text-xs text-gray-600">
            Info boxes on all devices:
            <button className="rounded border border-gray-300 px-1.5 py-0.5 hover:bg-gray-50" onClick={() => mapAllDevices((d) => ({ infoBox: { ...d.infoBox, show: true } }))}>Show</button>
            <button className="rounded border border-gray-300 px-1.5 py-0.5 hover:bg-gray-50" onClick={() => mapAllDevices((d) => (d.infoBox ? { infoBox: { ...d.infoBox, show: false } } : {}))}>Hide</button>
          </div>

          <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Layer properties</h4>
          {layers.length === 0 && <p className="mb-1 text-xs text-gray-400">Group devices, shapes and cables (e.g. Cameras, Wi-Fi, Power, Planned work) to show, hide, lock or leave them out of prints together.</p>}
          {layers.length > 0 && (
            <div className="grid grid-cols-[1fr_2rem_2.5rem_2.25rem_2rem_2.5rem_4.5rem_1rem] items-center gap-x-1 border-b border-gray-200 pb-0.5 text-[10px] font-medium text-gray-500">
              <span>Name</span><span className="text-right">#</span><span className="text-center">Visible</span><span className="text-center">Print</span>
              <span className="text-center">Lock</span><span className="text-center" title="New devices, shapes and cables go on the active layer">Active</span><span /><span />
            </div>
          )}
          <ul className="mb-2 space-y-0.5 pt-0.5">
            {layers.map((l) => (
              <li key={l.id} className="group grid grid-cols-[1fr_2rem_2.5rem_2.25rem_2rem_2.5rem_4.5rem_1rem] items-center gap-x-1">
                <input className="min-w-0 rounded border border-transparent px-1 text-sm hover:border-gray-200 focus:border-blue-400 focus:outline-none" value={l.name} onChange={(e) => renameLayer(l.id, e.target.value)} />
                <span className="text-right text-[10px] text-gray-400">{count(l.id)}</span>
                <input className="justify-self-center" type="checkbox" checked={l.visible} onChange={() => toggleLayer(l.id)} aria-label={`Show ${l.name}`} />
                <input className="justify-self-center" type="checkbox" checked={l.print !== false} onChange={(e) => updateLayer(l.id, { print: e.target.checked ? undefined : false })} aria-label={`Print ${l.name}`} title="Include in prints, PDF, pictures and the Word report" />
                <input className="justify-self-center" type="checkbox" checked={!!l.locked} onChange={(e) => updateLayer(l.id, { locked: e.target.checked || undefined })} aria-label={`Lock ${l.name}`} title="Items on this layer can't be selected, moved or deleted" />
                <input className="justify-self-center" type="radio" name="nc-active-layer" checked={!!l.active} onChange={() => setActiveLayer(l.id)} onClick={() => { if (l.active) setActiveLayer(null); }} aria-label={`Make ${l.name} the active layer`} />
                <button
                  className="rounded px-1 text-xs text-blue-600 hover:bg-blue-50 disabled:opacity-30"
                  disabled={!selected}
                  onClick={() => assignSelectionToLayer(l.id)}
                  title="Put the selected devices and cables on this layer"
                >
                  + selection
                </button>
                <button className="invisible rounded px-1 text-xs text-gray-400 hover:text-red-600 group-hover:visible" onClick={async () => { if (await ask(`Delete layer "${l.name}"? Its devices and cables stay, with no layer.`)) deleteLayer(l.id); }} aria-label={`Delete ${l.name}`}>✕</button>
              </li>
            ))}
          </ul>
          <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) { addLayer(newName.trim()); setNewName(''); } }}>
            <input className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-0.5 text-sm" placeholder="New layer name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button type="submit" disabled={!newName.trim()} className="rounded bg-gray-100 px-2 py-0.5 text-sm hover:bg-gray-200 disabled:opacity-50">Add</button>
          </form>
          {selected > 0 && layers.length > 0 && (
            <button className="mt-2 text-xs text-gray-500 hover:underline" onClick={() => assignSelectionToLayer(null)}>Remove selection from its layer</button>
          )}
          <div className="mt-2 text-right">
            <button className="rounded px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-100" onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
