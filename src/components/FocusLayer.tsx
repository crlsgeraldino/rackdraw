'use client';

import { Panel } from '@xyflow/react';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { focusCss, focusOptions, focusSet } from '@/lib/vlanFocus';
import { useCurrentPage, useCurrentProject, useDiagram } from '@/store/useDiagramStore';

/** View → Focus: the network (VLAN or subnet) everything else fades around; null = no focus. Not saved. */
export const useFocus = create<{ key: string | null }>(() => ({ key: null }));
export const setFocus = (key: string | null) => useFocus.setState({ key });

/** The fading (a stylesheet) and the bar naming the focused network, inside the canvas. */
export function FocusLayer() {
  const key = useFocus((s) => s.key);
  const project = useCurrentProject();
  const page = useCurrentPage();
  const options = useMemo(() => focusOptions(project), [project]);
  const opt = options.find((o) => o.key === key);
  const set = useMemo(() => (opt ? focusSet(page.nodes, page.edges, opt, project.vlans ?? []) : null), [opt, page.nodes, page.edges, project.vlans]);

  // Another client: its networks are different.
  useEffect(() => useDiagram.subscribe((s, prev) => { if (s.currentId !== prev.currentId) setFocus(null); }), []);
  // The network is gone (its VLAN deleted, its last cable removed): nothing to focus on.
  useEffect(() => { if (key && !opt) setFocus(null); }, [key, opt]);
  useEffect(() => {
    if (!key) return;
    const esc = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      // Esc first closes whatever dialog is open (photo viewer, Racks Overview…); only then the focus.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"], [role=alertdialog]')) return;
      if (!t?.closest('input, textarea, select')) setFocus(null);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [key]);

  if (!opt || !set) return null;
  const devices = page.nodes.filter((n) => n.type === 'device' && set.nodes.has(n.id)).length;
  return (
    <>
      <style>{focusCss(set)}</style>
      <Panel position="top-center">
        <div role="status" aria-label="Focus" className="flex items-center gap-2 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 py-1 pl-3 pr-1.5 text-xs text-amber-900 shadow-sm">
          <span className="font-semibold">Focus</span>
          <select
            aria-label="Focus on another network"
            className="max-w-64 rounded border border-amber-300 bg-white px-1 py-0 text-[11px]"
            value={opt.key}
            onChange={(e) => setFocus(e.target.value)}
          >
            {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <span className="text-amber-700">
            {devices} device{devices === 1 ? '' : 's'} · {set.edges.size} cable{set.edges.size === 1 ? '' : 's'} on this page
          </span>
          <button type="button" className="rounded-full px-2 py-0.5 font-medium text-amber-800 hover:bg-amber-100" onClick={() => setFocus(null)} title="Show everything again (Esc)">Clear</button>
        </div>
      </Panel>
    </>
  );
}
