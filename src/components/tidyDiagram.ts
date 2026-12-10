'use client';

import { useReactFlow } from '@xyflow/react';
import { activePage } from '@/lib/project';
import { drawsAsSymbol } from '@/lib/logicalIcon';
import { INFO_GAP, overlaySize } from '@/lib/overlays';
import { DEFAULT_SETUP, sheetSize } from '@/lib/pageSetup';
import { fixedDevices, moveZones, placeZones, tidyDevices, tidyLayout, tidyPrepare, type Box, type TidyItem, type TidyOptions } from '@/lib/tidy';
import { themeById } from '@/lib/themes';
import { safeFitView } from '@/lib/fit';
import type { AppNode } from '@/lib/types';
import { getStencil, useDiagram } from '@/store/useDiagramStore';

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/**
 * Design → Tidy Diagram on the active page, as one undo step: shows / adds what the options ask for and sets the
 * device look, waits for the page to be redrawn so every device, label and info box has its real size, then lays
 * the devices out on the page's sheets and boxes each rack. Returns a line saying what it did.
 */
export function useTidyDiagram() {
  const rf = useReactFlow<AppNode>();
  return async (o: TidyOptions & { icons: boolean; finish?: boolean }): Promise<string> => {
    const s = useDiagram.getState();
    // Finish the page: what a finished sheet carries (client settings, kept if the layout is undone).
    if (o.finish) {
      if (!s.projects[s.currentId].titleBlock?.show) s.updateTitleBlock({ show: true });
      s.setDisplay({ showLegend: true, cablePorts: true });
    }
    const page0 = activePage(s.projects[s.currentId]);
    const prep = tidyPrepare(page0, getStencil, o, o.icons);
    s.editPage((pg) => ({ ...pg, nodes: prep.nodes, edges: prep.edges, look: o.icons ? 'icons' : undefined }));
    // Redrawn (new look, shown devices) and measured by React Flow and the label / info box observers.
    for (let i = 0; i < 4; i++) await nextFrame();
    await new Promise((r) => setTimeout(r, 120));

    const st = useDiagram.getState();
    const project = st.projects[st.currentId];
    const page = activePage(project);
    // Only what the user can move: not locked, not on a hidden or locked layer (Data → Layers).
    const devices = tidyDevices(page, project.layers);
    if (devices.length < 2) return 'Add at least two devices to tidy.';
    const items: TidyItem[] = devices.map((n) => {
      const m = rf.getInternalNode(n.id)?.measured;
      const w0 = m?.width ?? 80, h0 = m?.height ?? 60;
      const stc = getStencil(n.data.stencilId);
      // An icon's / symbol's name sits beside it on the left (set in pass 1, or an icon cabled at the bottom, as the
      // canvas draws it); a faceplate's sits below, left-aligned.
      const drawnBeside = !!(rf.getNode(n.id)?.data as { labelBeside?: boolean } | undefined)?.labelBeside;
      const beside = (n.data.labelSide === 'left' || drawnBeside) && (stc?.style === 'icon' || drawsAsSymbol(page.look, stc));
      const label = overlaySize(`${n.id}|label`);
      const lw = label?.w ?? 0;
      // How far the drawing reaches left of the device's box (its name) and right of its x (name below, info box).
      const left = beside && label ? lw + 8 : 0;
      const info = n.data.infoBox?.show ? overlaySize(`${n.id}|info`) : undefined;
      const right = Math.max(beside ? w0 : Math.max(w0, lw), info ? w0 + INFO_GAP + info.w : 0);
      const h = beside ? Math.max(h0, label?.h ?? 0) : h0 + (label ? label.h + 6 : 0);
      return {
        id: n.id,
        w: Math.round(left + right),
        h: Math.round(Math.max(h, info?.h ?? 0)),
        left: Math.round(left),
        category: n.data.stencilId === 'internet' ? 'Internet' : stc?.category ?? 'Custom',
        name: n.data.name,
      };
    });
    // What stays put (locked devices, devices on a locked layer) is kept clear of, label included.
    const boxOf = (id: string): Box | undefined => {
      const n = rf.getInternalNode(id);
      if (!n?.measured?.width || !n.measured.height) return undefined;
      const label = overlaySize(`${id}|label`);
      const { x, y } = n.internals.positionAbsolute;
      return { x: x - (label ? label.w + 8 : 0), y, w: n.measured.width + (label ? label.w + 8 : 0), h: n.measured.height + (label ? label.h + 6 : 0) };
    };
    const obstacles = fixedDevices(page, project.layers).map((n) => boxOf(n.id)).filter((b): b is Box => !!b);
    // The page's notes move with the drawing (not locked ones, nor ones on a hidden or locked layer).
    const notes: TidyItem[] = page.nodes.filter((n) => n.type === 'note' && !n.data.locked && !n.hidden).flatMap((n) => {
      const m = rf.getInternalNode(n.id)?.measured;
      return m?.width && m.height ? [{ id: n.id, w: Math.round(m.width), h: Math.round(m.height), category: 'Layout', name: '' }] : [];
    });
    const plan = tidyLayout(page, items, project.racks ?? [], sheetSize(page.setup ?? DEFAULT_SETUP), getStencil, o, { obstacles, notes });
    // Rack boxes in the page's theme (its first zone colour).
    const color = themeById(page.theme ?? project.theme)?.zones[0];
    st.editPage((pg) => ({
      ...pg,
      nodes: placeZones(moveZones(pg.nodes.map((n) => (plan.positions.has(n.id) ? { ...n, position: plan.positions.get(n.id)! } : n)), plan.moved), plan.zones, color),
    }), false);
    setTimeout(() => safeFitView(rf, { padding: 0.1, duration: 300 }), 80);
    const done = [`Arranged ${devices.length} devices`];
    if (plan.moved.size) done.push(`kept them in ${plan.moved.size === 1 ? 'their zone' : `their ${plan.moved.size} zones`}`);
    if (plan.zones.length) done.push(`boxed ${plan.zones.map((z) => z.title).join(', ')}`);
    if (plan.unboxed.length) done.push(`didn't box ${plan.unboxed.join(', ')} (its devices are drawn in more than one zone)`);
    if (prep.shown.length) done.push(`showed ${prep.shown.join(', ')} (they were in the rack only)`);
    if (prep.internet) done.push('added the Internet above the modem');
    return `${done.join('; ')}. Undo with Ctrl+Z.`;
  };
}
