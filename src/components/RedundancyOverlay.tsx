'use client';

/*
 * Drawn over the diagram (and so in pictures and PDFs): a dashed outline round each HA pair / stack / cluster, and the
 * classic oval across the cables of each link bundle (LAG), with its label. Groups and bundles come from
 * lib/redundancy.ts; positions from the drawn devices and cable paths. Design → Redundancy turns them off.
 */
import { useNodesStore, ViewportPortal, type NodesStore } from '@xyflow/react';
import { useLayoutEffect, useMemo, useState } from 'react';
import { DEFAULT_DISPLAY } from '@/lib/display';
import { drawingCables } from '@/lib/rackOnly';
import { GROUP_LABEL, linkBundles, redundancyGroups } from '@/lib/redundancy';
import { getStencil, useCurrentPage, useCurrentProject } from '@/store/useDiagramStore';

const PAD = 16;
const INK = '#475569';

interface Ring { key: string; cx: number; cy: number; rx: number; ry: number; angle: number; label: string }

export function RedundancyOverlay() {
  const project = useCurrentProject();
  const page = useCurrentPage();
  const on = (project.display ?? DEFAULT_DISPLAY).showRedundancy !== false && page.kind !== 'logical' && page.kind !== 'floorplan';
  const drawn = useMemo(() => {
    if (!on) return null;
    const d = drawingCables(page.nodes, page.edges, getStencil);
    const edges = [...page.edges.filter((e) => !d.hidden.has(e.id)), ...d.via];
    return { groups: redundancyGroups(page.nodes, edges, getStencil, page.redundancy), bundles: linkBundles(page.nodes, edges, getStencil) };
  }, [on, page.nodes, page.edges, page.redundancy]);
  // Device boxes as drawn (React Flow's measured sizes), as a string so this re-renders only when they change.
  const boxKey = useNodesStore((s: NodesStore) => {
    if (!drawn?.groups.length) return '';
    // Every device: the members, and the others an outline must not take in.
    const out: string[] = [];
    for (const n of s.nodeLookup.values()) {
      if (n.type !== 'device' || n.hidden) continue;
      out.push(`${n.id},${Math.round(n.internals.positionAbsolute.x)},${Math.round(n.internals.positionAbsolute.y)},${Math.round(n.measured.width ?? 0)},${Math.round(n.measured.height ?? 0)}`);
    }
    return out.join(';');
  });
  const boxes = useMemo(() => new Map(boxKey ? boxKey.split(';').map((r) => { const [id, x, y, w, h] = r.split(','); return [id, { x: +x, y: +y, w: +w, h: +h }]; }) : []), [boxKey]);

  // Bundle ovals: across the bundle's cables where they run closest together, read from the drawn cable paths.
  const [rings, setRings] = useState<Ring[]>([]);
  const edgeKey = useNodesStore((s: NodesStore) => (drawn?.bundles.length ? [...s.nodeLookup.values()].map((n) => `${Math.round(n.internals.positionAbsolute.x)},${Math.round(n.internals.positionAbsolute.y)}`).join(';') : ''));
  useLayoutEffect(() => {
    if (!drawn?.bundles.length) { setRings((r) => (r.length ? [] : r)); return; }
    const frame = requestAnimationFrame(() => {
      const out: Ring[] = [];
      for (const b of drawn.bundles) {
        const paths = b.edges.map((id) => document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-path`)).filter((p): p is SVGPathElement => !!p);
        if (paths.length < 2) continue;
        let best: { t: number; spread: number; pts: DOMPoint[] } | null = null;
        for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.25, 0.75]) {
          const pts = paths.map((p) => p.getPointAtLength(p.getTotalLength() * t));
          let spread = 0;
          for (const a of pts) for (const c of pts) spread = Math.max(spread, Math.hypot(a.x - c.x, a.y - c.y));
          if (!best || spread < best.spread - 2) best = { t, spread, pts };
        }
        if (!best || best.spread > 90) continue;
        const p0 = paths[0], L = p0.getTotalLength();
        const a = p0.getPointAtLength(Math.max(0, L * best.t - 4)), c = p0.getPointAtLength(Math.min(L, L * best.t + 4));
        const angle = (Math.atan2(c.y - a.y, c.x - a.x) * 180) / Math.PI;
        const cx = best.pts.reduce((s, p) => s + p.x, 0) / best.pts.length, cy = best.pts.reduce((s, p) => s + p.y, 0) / best.pts.length;
        out.push({ key: b.key, cx, cy, rx: 6, ry: best.spread / 2 + 9, angle, label: b.label });
      }
      setRings(out);
    });
    return () => cancelAnimationFrame(frame);
  }, [drawn, edgeKey]);

  if (!drawn || (!drawn.groups.length && !rings.length)) return null;
  return (
    <ViewportPortal>
      <svg className="nc-redundancy pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} style={{ zIndex: 4 }} aria-hidden>
        {drawn.groups.map((g) => {
          const bs = g.members.map((m) => boxes.get(m)).filter((b): b is { x: number; y: number; w: number; h: number } => !!b);
          if (bs.length < 2) return null;
          const x = Math.min(...bs.map((b) => b.x)) - PAD, y = Math.min(...bs.map((b) => b.y)) - PAD;
          const w = Math.max(...bs.map((b) => b.x + b.w)) + PAD - x, h = Math.max(...bs.map((b) => b.y + b.h)) + PAD - y;
          // Only when the members sit together: an outline that would take in other devices is left out.
          const others = [...boxes.entries()].some(([id, b]) => !g.members.includes(id) && b.x + b.w / 2 > x && b.x + b.w / 2 < x + w && b.y + b.h / 2 > y && b.y + b.h / 2 < y + h);
          if (others) return null;
          const label = g.label || GROUP_LABEL[g.kind];
          const tw = label.length * 6.2 + 12;
          return (
            <g key={g.id} data-nc-group={label} data-x={x} data-y={y} data-w={w} data-h={h}>
              <rect x={x} y={y} width={w} height={h} rx={Math.min(26, h / 2)} fill="none" stroke={INK} strokeWidth={1.5} strokeDasharray="7 4" />
              <rect x={x + 14} y={y - 8} width={tw} height={16} rx={8} fill="#fff" stroke={INK} strokeWidth={1} />
              <text x={x + 14 + tw / 2} y={y + 4} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={INK} style={{ fontFamily: 'inherit' }}>{label}</text>
            </g>
          );
        })}
        {rings.map((r) => {
          // The label sits just past the oval's end, across the cables.
          const a = (r.angle * Math.PI) / 180, k = r.ry + 7;
          let lx = r.cx - Math.sin(a) * k, ly = r.cy + Math.cos(a) * k;
          if (Math.abs(Math.cos(a)) < 0.5 && lx < r.cx) lx = r.cx + Math.sin(a) * k; // vertical cables: label on the right
          const below = Math.abs(Math.cos(a)) >= 0.5;
          if (below && ly < r.cy) ly = r.cy - Math.cos(a) * k;
          return (
            <g key={r.key} data-nc-ring={r.label} data-cx={r.cx} data-cy={r.cy} data-rx={r.rx} data-ry={r.ry} data-angle={r.angle}>
              <ellipse cx={r.cx} cy={r.cy} rx={r.rx} ry={r.ry} transform={`rotate(${r.angle} ${r.cx} ${r.cy})`} fill="none" stroke="#111827" strokeWidth={1.6} />
              <text x={lx} y={ly + (below ? 9 : 3.5)} textAnchor={below ? 'middle' : 'start'} fontSize={10} fontWeight={600} fill="#111827" stroke="#fff" strokeWidth={3} paintOrder="stroke" style={{ fontFamily: 'inherit' }}>{r.label}</text>
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}
